"""Store Inventory Optimisation Dashboard (Gemba Concepts spec v3) - live on BigQuery.

GET  /            dashboard (index.html)
GET  /api/data    live stock + sales from BigQuery (cached 30 min, ?refresh=1 to force)
GET  /api/state   shared user state: settings, provision %, confirmed removal lists, approvals
POST /api/state   save shared state (every save is a new row = full history)
Login: HTTP Basic, env DASH_USER / DASH_PASS (skipped when unset, for local runs).
"""
import datetime, json, os, pathlib, threading, time
from flask import Flask, Response, jsonify, request, send_file
from google.cloud import bigquery

HERE = pathlib.Path(__file__).parent
PROJECT = "lucirajewelry-prod"
STATE_TABLE = f"{PROJECT}.reporting.inv_opt_state"
USER, PASSWORD = os.environ.get("DASH_USER", ""), os.environ.get("DASH_PASS", "")
CACHE_SECONDS = 1800

app = Flask(__name__)
bq = bigquery.Client(project=PROJECT)
_cache, _lock = {}, threading.Lock()


@app.before_request
def guard():
    if not USER:
        return None
    a = request.authorization
    if not a or a.username != USER or a.password != PASSWORD:
        return Response("Login required", 401, {"WWW-Authenticate": 'Basic realm="Inventory Optimisation"'})
    return None


def rows(sql_file):
    sql = (HERE / "sql" / sql_file).read_text(encoding="utf-8")
    return [list(r.values()) for r in bq.query(sql).result()]


@app.get("/")
def index():
    return send_file(HERE / "index.html")


@app.get("/api/data")
def data():
    with _lock:
        hit = _cache.get("data")
        if hit and time.time() - hit[0] < CACHE_SECONDS and not request.args.get("refresh"):
            return jsonify(hit[1])
        now = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=5, minutes=30)))
        payload = {"asof": now.strftime("%d %b %Y %H:%M IST"), "today": now.strftime("%Y-%m-%d"),
                   "pieces": rows("pieces.sql"), "sales": rows("sales.sql")}
        _cache["data"] = (time.time(), payload)
        return jsonify(payload)


@app.get("/api/state")
def get_state():
    sql = f"SELECT payload, FORMAT_TIMESTAMP('%d %b %Y %H:%M', ts, 'Asia/Kolkata') AS ts FROM `{STATE_TABLE}` ORDER BY ts DESC LIMIT 1"
    r = list(bq.query(sql).result())
    return jsonify({"state": json.loads(r[0]["payload"]), "ts": r[0]["ts"]} if r else {"state": None, "ts": None})


@app.post("/api/state")
def save_state():
    body = request.get_json(force=True)
    who = (body.pop("_by", "") or "")[:60]
    now = datetime.datetime.now(datetime.timezone.utc)
    errs = bq.insert_rows_json(STATE_TABLE, [{"ts": now.isoformat(), "saved_by": who, "payload": json.dumps(body)}])
    if errs:
        return jsonify({"ok": False, "error": str(errs)}), 500
    ist = now + datetime.timedelta(hours=5, minutes=30)
    return jsonify({"ok": True, "ts": ist.strftime("%d %b %Y %H:%M")})


if __name__ == "__main__":
    app.run(port=int(os.environ.get("PORT", 8080)), debug=True)
