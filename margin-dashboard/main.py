"""Lucira Margin Intelligence - Cloud Run service.

One billed sales line (RTS + Billed Returns, Sales_overview_table) joined to the ERP item cost of that line
(see margin.sql). Whole table is shipped to the browser (~5k lines) and every KPI / chart / table is computed
client-side so filters and totals always reconcile. Shared HTTP Basic login (DASH_USER / DASH_PASS).
"""
import datetime as dt, gzip, hmac, json, os, threading, urllib.request

from flask import Flask, Response, jsonify, request, send_from_directory
from google.cloud import bigquery

HERE = os.path.dirname(os.path.abspath(__file__))
TTL = int(os.environ.get("CACHE_TTL_SEC", "900"))
USER, PASSWORD = os.environ.get("DASH_USER", ""), os.environ.get("DASH_PASS", "")
SQL = open(os.path.join(HERE, "margin.sql"), encoding="utf-8").read()

app = Flask(__name__, static_folder=None)
_lock = threading.Lock()
_cache = {"data": None, "at": 0.0}


def _same(a, b):
    return hmac.compare_digest((a or "").encode(), (b or "").encode())


@app.before_request
def guard():
    if request.path in ("/healthz", "/favicon.ico"):
        return None
    if not USER or not PASSWORD:
        return Response("Auth not configured", 503)
    a = request.authorization
    if a and _same(a.username, USER) and _same(a.password, PASSWORD):
        return None
    return Response("Login required", 401, {"WWW-Authenticate": 'Basic realm="Lucira Margin"'})


def load(force=False):
    with _lock:
        import time
        if not force and _cache["data"] and time.time() - _cache["at"] < TTL:
            return _cache["data"]
        rows = list(bigquery.Client(project="lucirajewelry-prod").query(SQL).result())
        cols = list(rows[0].keys()) if rows else []
        ist = dt.timezone(dt.timedelta(hours=5, minutes=30))
        data = {
            "cols": cols,
            "rows": [[(float(v) if hasattr(v, "as_tuple") else v) for v in r.values()] for r in rows],
            "updated": dt.datetime.now(ist).strftime("%Y-%m-%d %H:%M IST"),
        }
        _cache.update(data=data, at=time.time())
        return data


POS_API = os.environ.get("POS_API", "https://pos-price-api-3mvv5mdr2q-el.a.run.app")
MTO_COLS = ["order_date", "order_type", "document_no", "item_line_no", "company_code", "channel", "item_code", "product_name",
            "item_group_name", "category", "karat_name", "metal_color_name", "pieces", "net_weight", "diamond_weight",
            "gold_rate_date", "gold_rate_24k", "metal_value", "diamond_cp", "gemstone_cp", "labour_cp", "total_cp", "net_sale", "cp_basis"]
_mto = {"data": None, "at": 0.0}


def load_mto(force=False):
    """MTO orders + their cost exactly as the PP dashboard's MTO Daily Margin tab computes it (pos-price-api /mto-margin)."""
    import time
    with _lock:
        if not force and _mto["data"] and time.time() - _mto["at"] < TTL:
            return _mto["data"]
        j = json.load(urllib.request.urlopen(POS_API + "/mto-margin" + ("?refresh=1" if force else ""), timeout=600))
        raw = urllib.request.urlopen(j["snapshot_url"], timeout=120).read()
        try:
            raw = gzip.decompress(raw)
        except OSError:
            pass
        d = json.loads(raw)
        ix = [d["columns"].index(c) for c in MTO_COLS]
        data = {"cols": MTO_COLS, "rows": [[r[i] for i in ix] for r in d["data"]],
                "updated": (d.get("snapshot") or {}).get("snapshot_created_at", "")[:16].replace("T", " ") + " UTC"}
        _mto.update(data=data, at=time.time())
        return data


@app.after_request
def nocache(resp):
    if resp.mimetype in ("text/html",):
        resp.headers["Cache-Control"] = "no-store"
    return resp


@app.route("/api/mto")
def api_mto():
    try:
        return jsonify(load_mto(force=request.args.get("refresh") == "1"))
    except Exception as e:
        return jsonify({"error": str(e)[:600]}), 500


@app.route("/mto")
def mto_page():
    return send_from_directory(os.path.join(HERE, "static"), "mto.html")


@app.route("/api/data")
def api_data():
    try:
        return jsonify(load(force=request.args.get("refresh") == "1"))
    except Exception as e:  # surface the reason instead of a blank page
        return jsonify({"error": str(e)[:600]}), 500


@app.route("/favicon.ico")
def favicon():
    return "", 204


@app.route("/healthz")
def healthz():
    return "ok"


@app.route("/")
def index():
    return send_from_directory(os.path.join(HERE, "static"), "shell.html")


@app.route("/rts")
def rts_page():
    return send_from_directory(os.path.join(HERE, "static"), "index.html")
