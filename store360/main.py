"""Store360 scorecard - Cloud Run service.

Serves the static dashboard and rebuilds store360_data.js live from BigQuery
(cached CACHE_TTL_SEC, default 15 min).

Public service (what everyone opens): one shared HTTP Basic login (DASH_USER / DASH_PASS) = view only.
Top right there is "Owner login". It sends the browser to the owner service, which sits behind Google IAP and
lets in only OWNER_EMAIL (data@lucirajewelry.com): Google asks for the e-mail. The owner service then hands back a
short-lived signed token (HMAC with OWNER_SECRET); the public service checks it, sets an 8 hour owner cookie and
only then shows the Excel upload and accepts /api/inputs/save (targets, Amply / review / Google / activity numbers,
saved to ds_imputed_reporting.store360_inputs).
"""
import base64, datetime as dt, hashlib, hmac, json, os, re, threading, time

from flask import Flask, Response, g, jsonify, redirect, request, send_from_directory
from google.cloud import bigquery

import build_store360_data as B

HERE = os.path.dirname(os.path.abspath(__file__))
TTL = int(os.environ.get("CACHE_TTL_SEC", "900"))
USER, PASSWORD = os.environ.get("DASH_USER", ""), os.environ.get("DASH_PASS", "")
MKT_USER, MKT_PASS = os.environ.get("MKT_USER", ""), os.environ.get("MKT_PASS", "")   # marketing team: view + Amply import/export only
MKT_EMAILS = {e.strip().lower() for e in os.environ.get("MKT_EMAILS", "").split(",") if e.strip()}   # Google accounts with marketing access
OWNER_EMAIL = os.environ.get("OWNER_EMAIL", "").strip().lower()          # set only on the IAP owner service
OWNER_ALLOWED = os.environ.get("OWNER_ALLOWED", "").strip().lower()      # set on the public service: who may become owner
OWNER_SECRET = os.environ.get("OWNER_SECRET", "").encode()
MAIN_URL = os.environ.get("MAIN_URL", "").rstrip("/")                    # owner service: where to send the token
OWNER_LOGIN_URL = os.environ.get("OWNER_LOGIN_URL", "")                  # public service: the owner service handoff URL
COOKIE = "s360_owner"
COOKIE_TTL = 8 * 3600


def _sign(payload):
    raw = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode()).decode().rstrip("=")
    return raw + "." + hmac.new(OWNER_SECRET, raw.encode(), hashlib.sha256).hexdigest()


def _verify(token, kind):
    try:
        raw, mac = token.rsplit(".", 1)
        if not OWNER_SECRET or not hmac.compare_digest(mac, hmac.new(OWNER_SECRET, raw.encode(), hashlib.sha256).hexdigest()):
            return None
        data = json.loads(base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4)))
        if data.get("k") != kind or data.get("x", 0) < time.time():
            return None
        return data
    except Exception:
        return None
app = Flask(__name__)
_lock = threading.Lock()
_cache = {"js": None, "at": 0.0, "error": None}


def _same(a, b):
    return hmac.compare_digest((a or "").encode(), (b or "").encode())


@app.before_request
def guard():
    g.role, g.user = None, None
    if OWNER_EMAIL:                                   # owner service: IAP puts the signed-in Google account in this header
        who = request.headers.get("X-Goog-Authenticated-User-Email", "").split(":")[-1].strip().lower()
        if who and who == OWNER_EMAIL:
            g.role, g.user = "admin", who
            return None
        if who and who in MKT_EMAILS:
            g.role, g.user = "marketing", who
            return None
        return Response("Access denied. This page is only for the owner and the marketing team.", 403)
    if not USER or not PASSWORD:
        return Response("Auth not configured", 503)
    a = request.authorization
    if a and MKT_USER and MKT_PASS and _same(a.username, MKT_USER) and _same(a.password, MKT_PASS):
        g.role, g.user = "marketing", a.username
        return None
    if a and _same(a.username, USER) and _same(a.password, PASSWORD):
        g.role, g.user = "viewer", a.username
        c = _verify(request.cookies.get(COOKIE, ""), "c")
        if c and OWNER_ALLOWED and str(c.get("e", "")).lower() == OWNER_ALLOWED:
            g.role, g.user = "admin", c["e"]
        elif c and str(c.get("e", "")).lower() in MKT_EMAILS:
            g.role, g.user = "marketing", c["e"]
        return None
    return Response("Login required", 401, {"WWW-Authenticate": 'Basic realm="Lucira Store360"'})


def snapshots(exclude):
    out, d = {}, os.path.join(HERE, "snapshots")
    if os.path.isdir(d):
        for fn in sorted(os.listdir(d)):
            if fn.endswith(".json") and fn[:-5] != exclude:
                out[fn[:-5]] = json.load(open(os.path.join(d, fn), encoding="utf8"))
    return out


FIRST_MONTH = os.environ.get("FIRST_MONTH", "2025-10")    # earliest month offered in the Month list (first store sale: Oct 2025)
_months = {}                                               # month -> {"p": payload, "at": built time}
_mlocks, _mlocks_guard = {}, threading.Lock()
_inv = {"v": None, "at": 0.0, "lock": threading.Lock()}


def _shift(month, n):
    y, m = divmod(int(month[:4]) * 12 + int(month[5:7]) - 1 + n, 12)
    return "%04d-%02d" % (y, m + 1)


def month_list():
    """Every month from FIRST_MONTH to the current IST month, oldest first."""
    cur, out, m = dt.datetime.now(B.IST).strftime("%Y-%m"), [], FIRST_MONTH
    while m <= cur:
        out.append(m)
        m = _shift(m, 1)
    return out


def _month_ttl(month):
    now = dt.datetime.now(B.IST)
    cur = now.strftime("%Y-%m")
    if month == cur or (month == _shift(cur, -1) and now.day <= 7):   # late returns / MTO still land in the first week
        return TTL
    return 6 * 3600                                                   # closed months: rebuilt a few times a day


def _inventory():
    with _inv["lock"]:
        if _inv["v"] is None or time.time() - _inv["at"] > TTL:
            _inv["v"], _inv["at"] = B.load_inventory(bigquery.Client(project=B.PROJECT)), time.time()
        return _inv["v"]


def get_month(month, force=False):
    """Month payload built live from BigQuery and cached per month. Raises RuntimeError when the month has no complete day."""
    c = _months.get(month)
    if c and not force and time.time() - c["at"] < _month_ttl(month):
        return c["p"]
    with _mlocks_guard:
        lock = _mlocks.setdefault(month, threading.Lock())
    with lock:
        c = _months.get(month)
        if c and not force and time.time() - c["at"] < _month_ttl(month):
            return c["p"]
        try:
            p = B.build_payload(month, quiet=True, inventory=_inventory())
        except Exception as e:
            if isinstance(e, RuntimeError) and "No complete day" in str(e):
                raise
            if c:                             # keep serving the last good copy
                return c["p"]
            snap = snapshots(None).get(month)
            if snap:
                return snap
            raise
        _months[month] = {"p": p, "at": time.time()}
        return p


def build_js(force=False):
    """The page loads the current and the previous month; any other month is fetched from /api/month/<YYYY-MM> on demand."""
    cur = dt.datetime.now(B.IST).strftime("%Y-%m")
    want, months, errs = [cur, _shift(cur, -1)], {}, {}

    def one(m):
        try:
            months[m] = get_month(m, force)
        except Exception as e:
            errs[m] = e
    ts = [threading.Thread(target=one, args=(m,)) for m in want]
    [t.start() for t in ts]
    [t.join() for t in ts]
    if not months:
        raise errs.get(_shift(cur, -1)) or errs.get(cur) or RuntimeError("no month could be built")
    latest = max(months)                       # first day of a month: no complete day yet, so the previous month leads
    available = [m for m in month_list() if m <= latest]
    js = "window.STORE360_DATA = " + json.dumps({"latest": latest, "months": months, "available": available},
                                                ensure_ascii=False, separators=(",", ":")) + ";\n"
    return js


@app.route("/api/month/<month>")
def api_month(month):
    if not re.fullmatch(r"\d{4}-\d{2}", month) or month not in month_list():
        return jsonify({"error": "unknown month"}), 404
    try:
        p = get_month(month, force=request.args.get("refresh") == "1")
    except RuntimeError as e:
        return jsonify({"error": str(e)[:200]}), 404
    except Exception as e:
        return jsonify({"error": "build failed: " + str(e)[:200]}), 500
    return Response(json.dumps(p, ensure_ascii=False, separators=(",", ":")), mimetype="application/json", headers={"Cache-Control": "no-store"})


def get_js(force=False):
    fresh = _cache["js"] and time.time() - _cache["at"] < TTL
    if fresh and not force:
        return _cache["js"]
    with _lock:
        if _cache["js"] and time.time() - _cache["at"] < TTL and not force:
            return _cache["js"]
        try:
            _cache["js"], _cache["at"], _cache["error"] = build_js(force), time.time(), None
        except Exception as e:                 # serve the last good copy rather than a blank page
            _cache["error"] = str(e)[:300]
            if not _cache["js"]:
                raise
        return _cache["js"]


@app.route("/")
def index():
    return send_from_directory(HERE, "index.html")


@app.route("/weekly")
def weekly():
    return send_from_directory(HERE, "weekly.html")


@app.route("/store360.js")
@app.route("/store360_engine.js")
def static_js():
    return send_from_directory(HERE, request.path.lstrip("/"), max_age=300)


@app.route("/store360_data.js")
def data_js():
    try:
        js = get_js(force=request.args.get("refresh") == "1")
    except Exception as e:
        return Response("// build failed: " + str(e)[:200], 500, mimetype="application/javascript")
    return Response(js, mimetype="application/javascript", headers={"Cache-Control": "no-store"})


TARGET_FIELDS = {"atv", "orders", "footfall", "schemes", "calls_per_day", "activities", "amply", "review_rate", "repeat_pct"}
MANUAL_FIELDS = {"amply_rate", "amply_basis", "amply_as_of", "google_rating", "google_review_count", "google_new_reviews",
                 "reviews_published", "reviews_eligible", "reviews_requests", "activities_done"}
STORE_IDS = {s["id"] for s in B.STORES}
SCHEMA = [bigquery.SchemaField("kind", "STRING", mode="REQUIRED"), bigquery.SchemaField("store_id", "STRING", mode="REQUIRED"),
          bigquery.SchemaField("month", "STRING", mode="REQUIRED"), bigquery.SchemaField("field", "STRING", mode="REQUIRED"),
          bigquery.SchemaField("value", "STRING"), bigquery.SchemaField("version", "INTEGER", mode="REQUIRED"),
          bigquery.SchemaField("loaded_at", "TIMESTAMP", mode="REQUIRED"), bigquery.SchemaField("loaded_by", "STRING")]


@app.route("/api/whoami")
def whoami():
    return jsonify({"role": g.role, "email": g.user if g.role in ("admin", "marketing") else None,
                    "login_url": OWNER_LOGIN_URL if (g.role != "admin" and OWNER_LOGIN_URL) else None})


@app.route("/owner-handoff")
def owner_handoff():                           # owner service only: IAP already proved the Google account
    if not OWNER_EMAIL or g.role not in ("admin", "marketing") or not MAIN_URL or not OWNER_SECRET:
        return Response("Not available", 404)
    return redirect(MAIN_URL + "/auth/owner?t=" + _sign({"k": "h", "e": g.user, "x": int(time.time()) + 120}))


@app.route("/auth/owner")
def auth_owner():                              # public service: accept the token from the owner service
    d = _verify(request.args.get("t", ""), "h")
    who = str((d or {}).get("e", "")).lower()
    if OWNER_EMAIL or not d or not OWNER_ALLOWED or not (who == OWNER_ALLOWED or who in MKT_EMAILS):
        return Response("Owner login failed or expired. Go back and click Owner login again.", 403)
    resp = redirect("/")
    resp.set_cookie(COOKIE, _sign({"k": "c", "e": who, "x": int(time.time()) + COOKIE_TTL}), max_age=COOKIE_TTL,
                    httponly=True, secure=True, samesite="Lax", path="/")
    return resp


@app.route("/auth/logout")
def auth_logout():
    resp = redirect("/")
    resp.delete_cookie(COOKIE, path="/")
    return resp


@app.route("/api/inputs/save", methods=["POST"])
def save_inputs():
    if g.role not in ("admin", "marketing"):
        return jsonify({"error": "owner only"}), 403
    body = request.get_json(silent=True) or {}
    kind, rows = body.get("kind"), body.get("rows")
    if g.role == "marketing" and (kind != "manual" or not isinstance(rows, list) or any(not str((r or {}).get("field", "")).startswith(("amply_day:", "amply_raw:")) for r in rows)):
        return jsonify({"error": "marketing access is limited to the Amply day-wise sheet"}), 403
    allowed = {"target": TARGET_FIELDS, "manual": MANUAL_FIELDS}.get(kind)
    if not allowed or not isinstance(rows, list) or not rows or len(rows) > 3000:
        return jsonify({"error": "bad request"}), 400
    clean = []
    for r in rows:
        sid, month, fld, val = r.get("store_id"), str(r.get("month", "")), r.get("field"), r.get("value")
        is_raw = kind == "manual" and sid == "AMPLY" and re.fullmatch(r"\d{4}-\d{2}", month) and isinstance(fld, str) and re.fullmatch(r"amply_raw:\d{4}-\d{2}-\d{2}:[^|]{1,80}", fld) and re.fullmatch(r"[0-9.]*(\|[0-9.]*){4}", str(val))
        if is_raw:
            clean.append((sid, month, fld, str(val)))
            continue
        is_day = kind == "manual" and sid in STORE_IDS and isinstance(fld, str) and re.fullmatch(r"amply_day:\d{4}-\d{2}-\d{2}", fld) and re.fullmatch(r"\d+(\.\d+)?\|(\d+(\.\d+)?)?", str(val))
        if is_day:
            clean.append((sid, month, fld, str(val)))
            continue
        is_rev = kind == "target" and sid in STORE_IDS and isinstance(fld, str) and re.fullmatch(r"revenue_day:\d{4}-\d{2}-\d{2}", fld) and fld[12:19] == month
        if is_rev:
            try:
                if float(val) < 0:
                    raise ValueError
            except (TypeError, ValueError):
                return jsonify({"error": "revenue target must be a number"}), 400
            clean.append((sid, month, fld, str(val)))
            continue
        if sid not in STORE_IDS or not re.fullmatch(r"\d{4}-\d{2}", month) or fld not in allowed or val is None or str(val).strip() == "":
            return jsonify({"error": "invalid row: %s" % json.dumps(r)[:120]}), 400
        if kind == "target" or fld not in ("amply_basis", "amply_as_of"):
            try:
                float(val)
            except (TypeError, ValueError):
                return jsonify({"error": "%s must be a number" % fld}), 400
        clean.append((sid, month, fld, str(val)))
    client = bigquery.Client(project=B.PROJECT)
    months = sorted({c[1] for c in clean})
    try:
        client.create_table(bigquery.Table(B.INPUTS_TABLE, schema=SCHEMA), exists_ok=True)
        ver = {}
        for m in months:
            q = client.query("SELECT IFNULL(MAX(version), 0) v FROM `%s` WHERE kind=@k AND month=@m" % B.INPUTS_TABLE,
                             job_config=bigquery.QueryJobConfig(query_parameters=[bigquery.ScalarQueryParameter("k", "STRING", kind), bigquery.ScalarQueryParameter("m", "STRING", m)]))
            ver[m] = list(q.result())[0]["v"] + 1
        now = dt.datetime.now(dt.timezone.utc).isoformat()
        payload = [{"kind": kind, "store_id": s_, "month": m, "field": f, "value": v, "version": ver[m], "loaded_at": now, "loaded_by": g.user} for s_, m, f, v in clean]
        client.load_table_from_json(payload, B.INPUTS_TABLE, job_config=bigquery.LoadJobConfig(schema=SCHEMA, write_disposition="WRITE_APPEND")).result()
    except Exception as e:
        return jsonify({"error": "BigQuery write failed: " + str(e)[:200]}), 500
    _cache["at"] = 0.0                        # next page load rebuilds with the new values
    return jsonify({"saved": len(clean), "versions": ver})


ACT_TABLE, ACT_STAGE = B.ACTIVITY_TABLE, B.ACTIVITY_TABLE + "_stage"
ACT_STORES = {"borivali": ("BO1", "Borivali"), "chembur": ("FCS", "Chembur"), "lajpat": ("LPN", "Lajpat Nagar"), "lajpatnagar": ("LPN", "Lajpat Nagar"),
              "noida": ("N18", "Noida"), "paschimvihar": ("PV1", "Paschim Vihar"), "pune": ("PN1", "Pune"), "malleshwaram": ("MAL", "Malleshwaram"),
              "malleshwarastore": ("MAL", "Malleshwaram"), "malleshwaramstore": ("MAL", "Malleshwaram")}
ACT_SCHEMA = [bigquery.SchemaField(n, t) for n, t in [
    ("activity_date", "DATE"), ("store_id", "STRING"), ("store", "STRING"), ("organized_from", "STRING"), ("status", "STRING"),
    ("activity_name", "STRING"), ("organizer", "STRING"), ("footfall", "FLOAT"), ("cost", "FLOAT"), ("completion_status", "STRING"),
    ("data_collected", "STRING"), ("data_sent_to_ho", "STRING"), ("schemes", "FLOAT"), ("expected_sale", "FLOAT"), ("data_collected_2", "STRING"),
    ("document_link", "STRING"), ("is_completed", "BOOL"), ("date_note", "STRING"), ("source_row", "INTEGER"), ("loaded_at", "TIMESTAMP"), ("loaded_by", "STRING")]]
ACT_COLS = [f.name for f in ACT_SCHEMA]


# ---- Top 20 customers (owner only: names and mobiles) and Top 20 styles (any signed-in role) -------------------------
_GST = float(json.load(open(os.path.join(HERE, "inputs.json"), encoding="utf8"))["config"]["gst_divisor"])
_top_cache = {}


def _top_args():
    f, t, st = request.args.get("from", ""), request.args.get("to", ""), request.args.get("store", "ALL")
    if not (re.fullmatch(r"\d{4}-\d{2}-\d{2}", f) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", t)) or f > t:
        return None
    ids = [s["id"] for s in B.STORES]
    sel = ids if st == "ALL" else [x for x in st.split(",") if x in ids]
    return (f, t, sel) if sel else None


def _top_run(key, sql, params):
    hit = _top_cache.get(key)
    if hit and time.time() - hit[0] < 600:
        return hit[1]
    client = bigquery.Client(project=B.PROJECT)
    rows = [dict(r) for r in client.query(sql, job_config=bigquery.QueryJobConfig(query_parameters=params)).result()]
    for r in rows:
        for k, v in list(r.items()):
            if hasattr(v, "isoformat"):
                r[k] = v.isoformat()
            elif v is not None and not isinstance(v, (int, float, str, bool)):
                r[k] = float(v)
    _top_cache[key] = (time.time(), rows)
    return rows


@app.route("/api/top-customers")
def api_top_customers():
    if g.role != "admin":
        return jsonify({"error": "owner only"}), 403
    a = _top_args()
    if not a:
        return jsonify({"error": "bad request"}), 400
    f, t, sel = a
    phone = B.PHONE.format(c="COALESCE(Cus_mobile, mobile1)")
    sql = f"""
      WITH s AS (
        SELECT {B.STORE_BY_CODE} store, Fullfillment fl, document_no, Transaction_Date d, party_name,
               COALESCE(NULLIF({phone}, ''), CONCAT('P', CAST(party_id AS STRING))) ph, NULLIF({phone}, '') mob, gross_amount/{_GST} net
        FROM {B.SALES}
        WHERE Channel='Store' AND Fullfillment IN ('Rts','Billed Returns') AND Transaction_Date BETWEEN @a AND @b)
      SELECT ph, ANY_VALUE(party_name) name, ANY_VALUE(mob) mobile, STRING_AGG(DISTINCT store ORDER BY store) stores,
             COUNT(DISTINCT IF(fl='Rts', document_no, NULL)) invoices, ROUND(SUM(net)) net, MAX(d) last_purchase
      FROM s WHERE store IN UNNEST(@stores)
      GROUP BY ph HAVING invoices > 0 ORDER BY net DESC LIMIT 20"""
    params = [bigquery.ScalarQueryParameter("a", "DATE", f), bigquery.ScalarQueryParameter("b", "DATE", t), bigquery.ArrayQueryParameter("stores", "STRING", sel)]
    try:
        rows = _top_run(("c", f, t, tuple(sel)), sql, params)
    except Exception as e:
        return jsonify({"error": str(e)[:200]}), 500
    return jsonify({"rows": rows, "from": f, "to": t, "stores": sel})


@app.route("/api/top-styles")
def api_top_styles():
    a = _top_args()
    if not a:
        return jsonify({"error": "bad request"}), 400
    f, t, sel = a
    codes = sorted({c for s in B.STORES if s["id"] in sel for c in s["codes"]})
    locs = ", ".join(repr(x) for x in sorted(B.NON_SELLABLE_LOCATIONS))
    sql = f"""
      WITH s AS (
        SELECT style_code, ANY_VALUE(COALESCE(NULLIF(style_name, ''), NULLIF(Product_Title, ''), NULLIF(Item_name, ''))) name,
               ANY_VALUE(NULLIF(type_name, '')) cat, SUM(IFNULL(pieces, 0)) qty, ROUND(SUM(gross_amount)/{_GST}) net
        FROM {B.SALES}
        WHERE Channel='Store' AND Fullfillment IN ('Rts','Billed Returns') AND Transaction_Date BETWEEN @a AND @b
          AND style_code IS NOT NULL AND {B.STORE_BY_CODE} IN UNNEST(@stores)
        GROUP BY style_code),
      k AS (
        SELECT style_code, SUM(IFNULL(pieces, 0)) stock
        FROM `{B.PROJECT}.ds_imputed_reporting.Live_inventory`
        WHERE IFNULL(location_name, '') NOT IN ({locs}) AND IFNULL(is_allocated, 0) != 1 AND company_code IN UNNEST(@codes)
        GROUP BY 1)
      SELECT s.style_code, s.name, s.cat, s.qty, s.net, IFNULL(k.stock, 0) stock
      FROM s LEFT JOIN k USING (style_code) ORDER BY s.net DESC LIMIT 20"""
    params = [bigquery.ScalarQueryParameter("a", "DATE", f), bigquery.ScalarQueryParameter("b", "DATE", t),
              bigquery.ArrayQueryParameter("stores", "STRING", sel), bigquery.ArrayQueryParameter("codes", "STRING", codes)]
    try:
        rows = _top_run(("s", f, t, tuple(sel)), sql, params)
    except Exception as e:
        return jsonify({"error": str(e)[:200]}), 500
    return jsonify({"rows": rows, "from": f, "to": t, "stores": sel})


@app.route("/api/activity/export")
def activity_export():
    if g.role not in ("admin", "marketing"):
        return jsonify({"error": "owner or marketing only"}), 403
    client = bigquery.Client(project=B.PROJECT)
    rows = client.query("""SELECT CAST(activity_date AS STRING) date, store, organized_from, status, activity_name, organizer, footfall, cost,
        completion_status, data_collected, data_sent_to_ho, schemes, expected_sale, data_collected_2, document_link
        FROM `%s` ORDER BY activity_date, store, source_row""" % ACT_TABLE).result()
    return jsonify([dict(r) for r in rows])


@app.route("/api/activity/save", methods=["POST"])
def activity_save():
    if g.role not in ("admin", "marketing"):
        return jsonify({"error": "owner or marketing only"}), 403
    rows = (request.get_json(silent=True) or {}).get("rows")
    if not isinstance(rows, list) or not rows or len(rows) > 3000:
        return jsonify({"error": "bad request"}), 400

    def txt(v):
        return None if v is None or str(v).strip() == "" else str(v).strip()[:300]

    def num(v):
        try:
            return float(v) if v is not None and str(v).strip() != "" else None
        except (TypeError, ValueError):
            return None
    out, now = {}, dt.datetime.now(dt.timezone.utc).isoformat()
    for i, r in enumerate(rows, start=1):
        d, sk = str(r.get("date") or ""), re.sub(r"[^a-z]", "", str(r.get("store") or "").lower())
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", d) or sk not in ACT_STORES or not txt(r.get("activity_name")):
            return jsonify({"error": "row %d needs a valid Date, a known Store and an Activity Name" % i}), 400
        sid, sname = ACT_STORES[sk]
        comp = txt(r.get("completion_status"))
        out[(d, sid, txt(r.get("activity_name")).lower())] = {
            "activity_date": d, "store_id": sid, "store": sname, "organized_from": txt(r.get("organized_from")), "status": txt(r.get("status")),
            "activity_name": txt(r.get("activity_name")), "organizer": txt(r.get("organizer")), "footfall": num(r.get("footfall")), "cost": num(r.get("cost")),
            "completion_status": comp, "data_collected": txt(r.get("data_collected")), "data_sent_to_ho": txt(r.get("data_sent_to_ho")),
            "schemes": num(r.get("schemes")), "expected_sale": num(r.get("expected_sale")), "data_collected_2": txt(r.get("data_collected_2")),
            "document_link": txt(r.get("document_link")), "is_completed": bool(comp and comp.lower() == "completed"), "date_note": None,
            "source_row": None, "loaded_at": now, "loaded_by": g.user}
    try:
        client = bigquery.Client(project=B.PROJECT)
        client.load_table_from_json(list(out.values()), ACT_STAGE, job_config=bigquery.LoadJobConfig(schema=ACT_SCHEMA, write_disposition="WRITE_TRUNCATE")).result()
        sets = ", ".join("%s = S.%s" % (c, c) for c in ACT_COLS if c not in ("activity_date", "store_id", "source_row"))
        job = client.query("""MERGE `%s` T USING `%s` S
            ON T.activity_date = S.activity_date AND T.store_id = S.store_id AND LOWER(IFNULL(T.activity_name, '')) = LOWER(IFNULL(S.activity_name, ''))
            WHEN MATCHED THEN UPDATE SET %s
            WHEN NOT MATCHED THEN INSERT (%s) VALUES (%s)""" % (ACT_TABLE, ACT_STAGE, sets, ", ".join(ACT_COLS), ", ".join("S." + c for c in ACT_COLS)))
        job.result()
        stats = job
    except Exception as e:
        return jsonify({"error": "BigQuery write failed: " + str(e)[:200]}), 500
    _cache["at"] = 0.0
    return jsonify({"saved": len(out), "inserted": getattr(stats, "num_dml_affected_rows", None)})


@app.route("/healthz")
def health():
    return {"ok": True, "cached_at": _cache["at"], "last_error": _cache["error"]}


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 8080)))
