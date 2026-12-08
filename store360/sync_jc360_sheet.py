"""Daily laptop job: download 'Reporting Format_Store.xlsx' from Drive as Excel, keep only the newest copy,
parse it (jc360_sheet.parse_workbook) and push the JSON to GCS, where the Store360 JC 360 tab reads it.

Auth: Drive with the owner's Google login added once by
    gcloud auth login data@lucirajewelry.com --enable-gdrive-access
GCS upload with the active gcloud account. Run: python sync_jc360_sheet.py
"""
import datetime as dt
import json
import os
import subprocess
import sys

import requests

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import jc360_sheet  # noqa: E402

ACCOUNT = os.environ.get("JC360_DRIVE_ACCOUNT", "data@lucirajewelry.com")
OUT_DIR = os.path.join(os.path.expanduser("~"), "Documents", "Store360 Sheet")
XLSX = os.path.join(OUT_DIR, "Reporting Format_Store.xlsx")
LOG = os.path.join(OUT_DIR, "sync_log.txt")
GCLOUD = "gcloud.cmd" if os.name == "nt" else "gcloud"


def log(msg):
    os.makedirs(OUT_DIR, exist_ok=True)
    line = f"{dt.datetime.now():%Y-%m-%d %H:%M:%S} {msg}"
    print(line)
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(line + "\n")


BQ_DATASET = os.environ.get("JC360_BQ_DATASET", "lucirajewelry-prod:ds_imputed_reporting")
SCHEMAS = {
    "store_sheet_activities": "load_date:DATE,file_modified:STRING,store_id:STRING,activity_date:DATE,activity_name:STRING,organizer:STRING,activity_type:STRING,plan_status:STRING,status:STRING,is_completed:BOOLEAN,footfall:FLOAT,cost:FLOAT,revenue:FLOAT",
    "store_sheet_product_requirements": "load_date:DATE,file_modified:STRING,store_id:STRING,request_date:DATE,product:STRING,category_detail:STRING,price_range:STRING,pcs:STRING,karat:STRING,owner:STRING,ho_remarks:STRING,sales_note:STRING",
    "store_sheet_agent_weekly": "load_date:DATE,file_modified:STRING,store_id:STRING,week_label:STRING,agent_name:STRING,total_calls:FLOAT,visit_confirmed:FLOAT,visit_done:FLOAT,converted:FLOAT,revenue:FLOAT,revenue_target:FLOAT,revenue_achieved:FLOAT,walkin_target:FLOAT,walkin_achieved:FLOAT,google_reviews:FLOAT,schemes_done:FLOAT,pipeline:STRING",
    "store_sheet_weekly_metrics": "load_date:DATE,file_modified:STRING,store_id:STRING,week_label:STRING,metric:STRING,target:FLOAT,last_week_value:FLOAT,last_week_text:STRING",
}


def _f(x):
    return x if isinstance(x, (int, float)) and not isinstance(x, bool) else None


def bq_rows(v):
    """Parsed workbook -> {table: [rows]} (full refresh each run)."""
    ld, fm = dt.date.today().isoformat(), v.get("modified")
    t = {k: [] for k in SCHEMAS}
    for a in v["activities"]:
        t["store_sheet_activities"].append(dict(load_date=ld, file_modified=fm, store_id=a["store"], activity_date=a["date"], activity_name=a["name"],
            organizer=a["organizer"], activity_type=a["type"], plan_status=a["plan"], status=a["status"], is_completed=a["done"],
            footfall=_f(a["footfall"]), cost=_f(a["cost"]), revenue=_f(a["revenue"])))
    for r in v["requirements"]:
        t["store_sheet_product_requirements"].append(dict(load_date=ld, file_modified=fm, store_id=r["store"], request_date=r["date"], product=r["product"],
            category_detail=r["category"], price_range=r["price"], pcs=r["pcs"], karat=r["karat"], owner=r["owner"], ho_remarks=r["remarks"], sales_note=r["sales_note"]))
    for sid, w in v["weekly"].items():
        for n, a in w["agents"].items():
            t["store_sheet_agent_weekly"].append(dict(load_date=ld, file_modified=fm, store_id=sid, week_label=w["period"], agent_name=n,
                total_calls=_f(a.get("calls")), visit_confirmed=_f(a.get("visit_confirmed")), visit_done=_f(a.get("visit_done")), converted=_f(a.get("converted")),
                revenue=_f(a.get("revenue")), revenue_target=_f(a.get("rev_target")), revenue_achieved=_f(a.get("rev_achieved")),
                walkin_target=_f(a.get("walkin_target")), walkin_achieved=_f(a.get("walkin_achieved")), google_reviews=_f(a.get("reviews")),
                schemes_done=_f(a.get("schemes")), pipeline=None if a.get("pipeline") is None else str(a.get("pipeline"))))
        for m, x in w["metrics"].items():
            t["store_sheet_weekly_metrics"].append(dict(load_date=ld, file_modified=fm, store_id=sid, week_label=w["period"], metric=m,
                target=_f(x["target"]), last_week_value=_f(x["last"]), last_week_text=None if _f(x["last"]) is not None or x["last"] is None else str(x["last"])))
    return t


def load_bq(v):
    """Full refresh of the four tables (WRITE_TRUNCATE) with the BigQuery client (Application Default Credentials)."""
    from google.cloud import bigquery
    proj, ds = BQ_DATASET.split(":")
    client = bigquery.Client(project=proj)
    for name, rows in bq_rows(v).items():
        schema = [bigquery.SchemaField(c.split(":")[0], c.split(":")[1]) for c in SCHEMAS[name].split(",")]
        cfg = bigquery.LoadJobConfig(schema=schema, write_disposition="WRITE_TRUNCATE",
                                     source_format=bigquery.SourceFormat.NEWLINE_DELIMITED_JSON)
        client.load_table_from_json(rows, f"{proj}.{ds}.{name}", job_config=cfg).result()
        log(f"BQ {name}: {len(rows)} rows")


def main():
    try:
        content, modified = jc360_sheet._public_download()          # 'anyone with the link' share: no login
    except Exception as e:
        log(f"public link failed ({e}); trying the Drive login")
        tok = subprocess.run([GCLOUD, "auth", "print-access-token", f"--account={ACCOUNT}"], capture_output=True, text=True, check=True).stdout.strip()
        h = {"Authorization": f"Bearer {tok}"}
        base = f"https://www.googleapis.com/drive/v3/files/{jc360_sheet.FILE_ID}"
        r = requests.get(base, headers=h, params={"alt": "media", "supportsAllDrives": "true"}, timeout=120)
        r.raise_for_status()
        content = r.content
        modified = requests.get(base, headers=h, params={"fields": "modifiedTime", "supportsAllDrives": "true"}, timeout=30).json().get("modifiedTime")
    os.makedirs(OUT_DIR, exist_ok=True)
    tmp = XLSX + ".new"
    with open(tmp, "wb") as f:
        f.write(content)
    v = jc360_sheet.parse_workbook(content)          # fails here -> old copy stays, nothing pushed
    if os.path.exists(XLSX):
        os.remove(XLSX)                                 # old copy out, new copy in
    os.replace(tmp, XLSX)
    v["modified"] = modified or dt.datetime.now().strftime("%Y-%m-%d %H:%M IST (downloaded)")
    v["synced"] = dt.datetime.now().strftime("%Y-%m-%d %H:%M")
    js = os.path.join(OUT_DIR, "jc360_sheet.json")
    with open(js, "w", encoding="utf-8") as f:
        json.dump(v, f, ensure_ascii=False)
    with open(jc360_sheet.SNAPSHOT, "w", encoding="utf-8") as f:   # bundled fallback stays fresh too
        json.dump(v, f, ensure_ascii=False)
    import google.auth, google.auth.transport.requests as gtr          # GCS upload with Application Default Credentials
    creds, _ = google.auth.default(scopes=["https://www.googleapis.com/auth/devstorage.read_write"])
    with open(js, "rb") as fh:
        up = gtr.AuthorizedSession(creds).post(f"https://storage.googleapis.com/upload/storage/v1/b/{jc360_sheet.GCS_BUCKET}/o",
                                              params={"uploadType": "media", "name": jc360_sheet.GCS_OBJECT}, data=fh.read(),
                                              headers={"Content-Type": "application/json"}, timeout=60)
    up.raise_for_status()
    load_bq(v)
    log(f"OK {len(content)} bytes, file saved {v['modified']}, activities {len(v['activities'])}, requirements {len(v['requirements'])}")


if __name__ == "__main__":
    try:
        if "--bq-from-snapshot" in sys.argv:      # load BigQuery from the last parsed copy (no Drive call)
            with open(jc360_sheet.SNAPSHOT, encoding="utf-8") as fh:
                load_bq(json.load(fh))
        else:
            main()
    except Exception as e:
        log(f"FAILED {e}")
        sys.exit(1)
