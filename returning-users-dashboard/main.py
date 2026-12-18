"""Lucira Returning Users - Cloud Run service.

Serves the dashboard page and two JSON endpoints that read BigQuery live (see queries.py):
  /api/daily              last 90 days, one row per day (returning and all users)
  /api/range?from=&to=    everything that depends on the picked dates: KPI totals with the
                          same-length period before, sources, landing pages, new vs returning,
                          platforms and campaigns, plus the 7 days ending on the range end
Results are cached in memory for 15 minutes. GA4 data is refreshed in BigQuery every 6 hours by
the scheduled query "Returning users sessions refresh".
Access: one shared HTTP Basic login (DASH_USER / DASH_PASS), same pattern as Store360
and webengage-pulse.
"""
import datetime as dt
import hmac
import os
import re
import threading
import time

from flask import Flask, Response, jsonify, request, send_from_directory

import queries

HERE = os.path.dirname(os.path.abspath(__file__))
USER, PASSWORD = os.environ.get("DASH_USER", ""), os.environ.get("DASH_PASS", "")
TTL = 15 * 60

app = Flask(__name__)
_cache = {}
_lock = threading.Lock()


def cached(key, fn):
    now = time.time()
    with _lock:
        hit = _cache.get(key)
        if hit and now - hit[0] < TTL:
            return hit[1]
    val = fn()
    with _lock:
        if len(_cache) > 200:
            _cache.clear()
        _cache[key] = (now, val)
    return val


def _same(a, b):
    return hmac.compare_digest((a or "").encode(), (b or "").encode())


@app.before_request
def guard():
    if request.path == "/healthz":
        return None
    if not USER or not PASSWORD:
        return Response("Auth not configured", 503)
    a = request.authorization
    if a and _same(a.username, USER) and _same(a.password, PASSWORD):
        return None
    return Response("Login required", 401, {"WWW-Authenticate": 'Basic realm="Lucira Returning Users"'})


@app.get("/")
def index():
    resp = send_from_directory(os.path.join(HERE, "static"), "index.html")
    resp.headers["Cache-Control"] = "no-cache"
    return resp


@app.get("/static/<path:p>")
def static_files(p):
    resp = send_from_directory(os.path.join(HERE, "static"), p)
    resp.headers["Cache-Control"] = "no-cache"
    return resp


def _err(e):
    app.logger.exception("query failed")
    return jsonify({"error": "The data could not be read from BigQuery: " + str(e)[:300]}), 500


@app.get("/api/daily")
def api_daily():
    try:
        return jsonify(cached("daily", queries.daily))
    except Exception as e:  # noqa: BLE001
        return _err(e)


DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


@app.get("/api/range")
def api_range():
    f, t = request.args.get("from", ""), request.args.get("to", "")
    if not (DATE_RE.match(f) and DATE_RE.match(t)):
        return jsonify({"error": "from and to must be YYYY-MM-DD"}), 400
    try:
        a, b = dt.date.fromisoformat(f), dt.date.fromisoformat(t)
    except ValueError:
        return jsonify({"error": "Not a real date"}), 400
    if abs((b - a).days) > 120:
        return jsonify({"error": "Pick at most 120 days"}), 400
    try:
        return jsonify(cached("range:%s:%s" % (f, t), lambda: queries.range_data(f, t)))
    except Exception as e:  # noqa: BLE001
        return _err(e)


@app.get("/healthz")
def healthz():
    return "ok"


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", "8080")), debug=True)
