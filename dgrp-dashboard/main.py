"""Lucira DGRP (Lock & Key) dashboard - Cloud Run service.

  /                  the dashboard page (static/index.html)
  /api/data          every row the page needs from lucirajewelry-prod.lucira_api (dgrp_* tables) (see queries.py), cached 5 min
  /api/data?sample=1 the one example plan from the DGRP schema guide, run through the same SQL,
                     so the page can be checked before the BigQuery copy has rows
Access: one shared HTTP Basic login (DASH_USER / DASH_PASS), same pattern as the other Lucira dashboards.
"""
import datetime as dt
import hmac
import os
import threading
import time

from flask import Flask, Response, jsonify, request, send_from_directory

import queries

HERE = os.path.dirname(os.path.abspath(__file__))
USER, PASSWORD = os.environ.get("DASH_USER", ""), os.environ.get("DASH_PASS", "")
TTL = 5 * 60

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
    return Response("Login required", 401, {"WWW-Authenticate": 'Basic realm="Lucira DGRP"'})


@app.get("/")
def index():
    resp = send_from_directory(os.path.join(HERE, "static"), "index.html")
    resp.headers["Cache-Control"] = "no-cache"
    return resp


@app.get("/api/data")
def api_data():
    sample = request.args.get("sample") == "1"
    try:
        def build():
            d = queries.load(queries.sample_tables() if sample else None)
            d["sample"] = sample
            d["read_at"] = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            return d
        if request.args.get("fresh") == "1":
            with _lock:
                _cache.pop("sample" if sample else "live", None)
        return jsonify(cached("sample" if sample else "live", build))
    except Exception as e:  # noqa: BLE001
        app.logger.exception("query failed")
        return jsonify({"error": "The data could not be read from BigQuery: " + str(e)[:300]}), 500


@app.get("/healthz")
def healthz():
    return "ok"


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", "8080")), debug=True)
