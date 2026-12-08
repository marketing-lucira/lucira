"""JC 360 inputs from the store team's workbook "Reporting Format_Store.xlsx" (Google Drive).

Reads three things the ERP / FreJun do not have:
  * '<Store> New Weekly Format' tabs -> store metric targets (Store Activity, Scheme, Calls Made, ...), latest week
    values (Store SOP, Google reviews ...) and the AGENT-WISE CALLING block (per JC: total calls, visit confirmed,
    visit done, converted, revenue, walk-in target / achieved, Google reviews taken, schemes done).
  * 'Activites' tab -> every activity with date, store, name, organiser, footfall, cost, status (Completed = done).
  * 'Product Requirement' tab -> product requests raised by each store.

Live: the file is downloaded through the Drive API with the service's own credentials (the file must be shared with
the Cloud Run service account). If that fails, the last parsed copy bundled in jc360_sheet.json is used and the payload
says so (source = 'snapshot').
"""
import datetime as dt
import io
import json
import os
import re
import time

HERE = os.path.dirname(os.path.abspath(__file__))
FILE_ID = os.environ.get("JC360_FILE_ID", "12QRT3XYS39ZFct6SsyrucUIuFl6IbNiX")
SNAPSHOT = os.path.join(HERE, "jc360_sheet.json")
GCS_BUCKET = os.environ.get("JC360_BUCKET", "lucirajewelry-prod-dashboards")
GCS_OBJECT = os.environ.get("JC360_OBJECT", "store360/jc360_sheet.json")   # written daily by sync_jc360_sheet.py on the laptop

NAMES = {"chembur": "FCS", "pune": "PN1", "noida": "N18", "borivali": "BO1", "paschimvihar": "PV1", "pachimvihar": "PV1",
         "lajpat": "LPN", "lajpatnagar": "LPN", "malleshwaram": "MAL", "malleshwaramstore": "MAL", "kondapur": "KON",
         "somajiguda": "FHY", "somajigoda": "FHY", "somajigura": "FHY", "hsr": "HSR"}
STORE_METRICS = ["Store Organic Footfalls", "Store Activity Footfalls", "Store Activity", "Order", "Revenue", "Scheme",
                 "Reviews", "Calls Made", "Store SOP", "Store Visit Raised", "Walkins from Raised", "Lifetime Reviews",
                 "Lifetime Rating", "Birthday invites", "Whatsapp Broadcast", "Non Buyer Data"]
AGENT_KEYS = [("total calls", "calls"), ("visit confirmed", "visit_confirmed"), ("visit done", "visit_done"),
              ("converted%", None), ("converted", "converted"), ("revenue target", "rev_target"),
              ("revenue achieved", "rev_achieved"), ("revenue", "revenue"), ("walkin target", "walkin_target"),
              ("walkin achieved", "walkin_achieved"), ("google review", "reviews"), ("schemes done", "schemes"),
              ("pipeline", "pipeline")]
_cache = {"t": 0, "v": None}


def _key(s):
    return re.sub(r"[^a-z]", "", str(s or "").lower())


def store_of(s):
    k = _key(s)
    if k in NAMES:
        return NAMES[k]
    for n, sid in NAMES.items():
        if k.startswith(n):
            return sid
    return None


def _num(v):
    if v is None or isinstance(v, (dt.date, dt.datetime)):
        return None
    if isinstance(v, (int, float)):
        return float(v)
    s = str(v).replace(",", "").replace("₹", "").strip()
    try:
        return float(s)
    except ValueError:
        return None


def _date(v):
    if isinstance(v, dt.datetime):
        return v.date().isoformat()
    if isinstance(v, dt.date):
        return v.isoformat()
    s = str(v or "").strip()
    for f in ("%d-%m-%Y", "%d/%m/%Y", "%Y-%m-%d", "%d-%b-%Y", "%d-%b-%y"):
        try:
            return dt.datetime.strptime(s, f).date().isoformat()
        except ValueError:
            pass
    return None


def _txt(v):
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    if isinstance(v, (dt.date, dt.datetime)):
        return v.strftime("%d-%m-%Y")
    return re.sub(r"\s+", " ", str(v)).strip()


def _rows(ws):
    return [list(r) for r in ws.iter_rows(values_only=True)]


def parse_weekly(ws):
    rows = _rows(ws)
    out = {"metrics": {}, "agents": {}, "period": ""}
    for r in rows[:3]:          # week label, e.g. '26th Nov - 2nd December'
        for v in r[:12]:
            if isinstance(v, str) and re.search(r"\d", v) and re.search(r"nov|dec|jan|feb|mar|oct|to", v, re.I) and len(v) < 40:
                out["period"] = out["period"] or v.strip()
    i = 0
    while i < len(rows):
        r = rows[i] + [None] * 8
        lab = _txt(r[0])
        if _key(lab) == "parameters":                         # AGENT-WISE CALLING block
            names = [_txt(v) for v in r[1:12]]
            cols = [(j + 1, n) for j, n in enumerate(names) if n]
            i += 1
            while i < len(rows):
                rr = rows[i] + [None] * 12
                l2 = _txt(rr[0]).lower()
                if not l2 or l2 in ("date", "staff name", "loss of sales reason"):
                    break
                key = None
                for pat, k in AGENT_KEYS:
                    if l2.startswith(pat):
                        key = k
                        break
                if key:
                    for c, n in cols:
                        a = out["agents"].setdefault(n.title(), {})
                        val = _num(rr[c])
                        a[key] = val if val is not None else (_txt(rr[c]) or None)
                i += 1
            out["agents"] = {n: a for n, a in out["agents"].items()
                             if not n.lower().startswith("agent name") and any(v not in (None, "") for v in a.values())}
            continue
        k = _key(lab)
        for m in STORE_METRICS:
            if k == _key(m) and m not in out["metrics"]:
                out["metrics"][m] = {"target": _num(r[1]), "last": _num(r[3]) if _num(r[3]) is not None else _txt(r[3]) or None}
        i += 1
    return out


def parse_activities(ws):
    rows = _rows(ws)
    out = []
    for r in rows[1:]:
        r = r + [None] * 18
        sid = store_of(r[2])
        if not sid or not (r[5] or r[4]):
            continue
        status = _txt(r[9]) or _txt(r[4])
        out.append({"date": _date(r[1]), "store": sid, "type": _txt(r[3]), "plan": _txt(r[4]), "name": _txt(r[5]),
                    "organizer": _txt(r[6]), "footfall": _num(r[7]), "cost": _num(r[8]), "status": status,
                    "done": bool(re.search(r"complet|^done$", status, re.I)), "revenue": _num(r[17])})
    return out


def parse_requirements(ws):
    rows = _rows(ws)
    hdr = next((i for i, r in enumerate(rows[:10]) if _key(r[0]) == "date"), 3)
    out = []
    for r in rows[hdr + 1:]:
        r = r + [None] * 17
        sid = store_of(r[1])
        if not sid or not r[2]:
            continue
        out.append({"date": _date(r[0]), "store": sid, "product": _txt(r[2]), "category": _txt(r[3]), "remarks": _txt(r[4]),
                    "owner": _txt(r[7]), "price": _txt(r[9]), "pcs": _txt(r[13]), "karat": _txt(r[14]), "sales_note": _txt(r[16])})
    return out


def parse_workbook(data):
    import openpyxl
    wb = openpyxl.load_workbook(io.BytesIO(data), data_only=True)
    weekly = {}
    for n in wb.sheetnames:
        if "weekly format" in n.lower():
            sid = store_of(n.lower().replace("new weekly format", ""))
            if sid:
                weekly[sid] = parse_weekly(wb[n])
    acts = parse_activities(wb["Activites"]) if "Activites" in wb.sheetnames else []
    reqs = parse_requirements(wb["Product Requirement"]) if "Product Requirement" in wb.sheetnames else []
    return {"weekly": weekly, "activities": acts, "requirements": reqs}


def _public_download():
    """Works once the file is shared 'Anyone with the link - Viewer': no login needed."""
    import requests
    r = requests.get("https://drive.google.com/uc", params={"export": "download", "id": FILE_ID}, timeout=90)
    r.raise_for_status()
    if not r.content.startswith(b"PK"):          # an xlsx is a zip; anything else is a login / error page
        raise RuntimeError("file is not shared 'anyone with the link' (got %s)" % r.headers.get("content-type"))
    return r.content, None


def _download():
    try:
        return _public_download()
    except Exception as pub_err:
        try:
            return _drive_api_download()
        except Exception as e:
            raise RuntimeError(f"public link: {pub_err} | drive api: {e}")


def _drive_api_download():
    import google.auth
    import google.auth.transport.requests as gtr
    creds, _ = google.auth.default(scopes=["https://www.googleapis.com/auth/drive.readonly"])
    s = gtr.AuthorizedSession(creds)
    r = s.get(f"https://www.googleapis.com/drive/v3/files/{FILE_ID}", params={"alt": "media", "supportsAllDrives": "true"}, timeout=60)
    r.raise_for_status()
    m = s.get(f"https://www.googleapis.com/drive/v3/files/{FILE_ID}", params={"fields": "modifiedTime", "supportsAllDrives": "true"}, timeout=30).json()
    return r.content, m.get("modifiedTime")


def _from_gcs():
    import google.auth
    import google.auth.transport.requests as gtr
    from urllib.parse import quote
    creds, _ = google.auth.default(scopes=["https://www.googleapis.com/auth/devstorage.read_only"])
    r = gtr.AuthorizedSession(creds).get(f"https://storage.googleapis.com/storage/v1/b/{GCS_BUCKET}/o/{quote(GCS_OBJECT, safe='')}",
                                         params={"alt": "media"}, timeout=30)
    r.raise_for_status()
    return r.json()


def load():
    """-> parsed workbook + {'source': 'live'|'snapshot', 'modified': ..., 'error': ...}. 10-min cache."""
    if _cache["v"] is not None and time.time() - _cache["t"] < 600:
        return _cache["v"]
    try:
        data, mod = _download()
        v = parse_workbook(data)
        v.update(source="live", modified=mod, error=None)
    except Exception as e:
        try:
            v = _from_gcs()
            v.update(source="laptop", error=None)
            _cache.update(t=time.time(), v=v)
            return v
        except Exception as e3:
            e = Exception(f"{e} | gcs: {e3}")
        try:
            with open(SNAPSHOT, encoding="utf-8") as f:
                v = json.load(f)
            v.update(source="snapshot", error=str(e)[:200])
        except Exception as e2:
            v = {"weekly": {}, "activities": [], "requirements": [], "source": "none", "error": str(e2)[:200]}
    _cache.update(t=time.time(), v=v)
    return v


if __name__ == "__main__":   # python jc360_sheet.py <path to xlsx> [modifiedTime]  -> refresh the bundled snapshot
    import sys
    with open(sys.argv[1], "rb") as f:
        v = parse_workbook(f.read())
    v["modified"] = sys.argv[2] if len(sys.argv) > 2 else None
    with open(SNAPSHOT, "w", encoding="utf-8") as f:
        json.dump(v, f, ensure_ascii=False, indent=0)
    print({k: len(v[k]) for k in ("weekly", "activities", "requirements")},
          {s: (len(w["agents"]), len(w["metrics"]), w["period"]) for s, w in v["weekly"].items()})
