"""WebEngage Delivery Pulse - Cloud Run service.

Serves the dashboard page and three JSON endpoints that query BigQuery live
(results cached CACHE_TTL_SEC per date range, default 15 min).
Access: one shared HTTP Basic login (DASH_USER / DASH_PASS), same pattern as Store360.
"""
import datetime as dt
import hmac
import os
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor

from flask import Flask, Response, jsonify, request, send_from_directory
from google.cloud import bigquery

import sql as Q

HERE = os.path.dirname(os.path.abspath(__file__))
TTL = int(os.environ.get("CACHE_TTL_SEC", "900"))
USER, PASSWORD = os.environ.get("DASH_USER", ""), os.environ.get("DASH_PASS", "")
PROJECT = os.environ.get("BQ_PROJECT", "lucirajewelry-prod")

app = Flask(__name__)
_client = None
_cache = {}
_lock = threading.Lock()


def client():
    global _client
    if _client is None:
        _client = bigquery.Client(project=PROJECT, location=os.environ.get("BQ_LOCATION", "US"))
    return _client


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
    return Response("Login required", 401, {"WWW-Authenticate": 'Basic realm="Lucira WebEngage Pulse"'})


def _rows(sql, params=None, location=None):
    cfg = bigquery.QueryJobConfig(
        query_parameters=[bigquery.ScalarQueryParameter(k, "DATE", v) for k, v in (params or {}).items()],
        labels={"app": "webengage-pulse"},
    )
    out = []
    for r in client().query(sql, job_config=cfg, location=location).result(timeout=240):
        d = dict(r.items())
        for k, v in d.items():
            if isinstance(v, (dt.date, dt.datetime)):
                d[k] = v.isoformat()
        out.append(d)
    return out


def cached(key, fn):
    now = time.time()
    hit = _cache.get(key)
    if hit and now - hit[0] < TTL:
        return hit[1]
    val = fn()
    with _lock:
        _cache[key] = (now, val)
        if len(_cache) > 300:  # keep memory small
            for k in sorted(_cache, key=lambda k: _cache[k][0])[:100]:
                _cache.pop(k, None)
    return val


def _dates():
    try:
        s = dt.date.fromisoformat(request.args.get("start", ""))
        e = dt.date.fromisoformat(request.args.get("end", ""))
    except ValueError:
        return None, None, "start and end must be dates like 2026-07-10"
    if s > e:
        return None, None, "start is after end"
    return s, e, None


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


@app.get("/healthz")
def healthz():
    return "ok"


@app.get("/api/bounds")
def api_bounds():
    try:
        return jsonify(rows=cached("bounds", lambda: _rows(Q.BOUNDS)))
    except Exception as ex:  # surface the BigQuery message to the page
        return jsonify(error=str(ex)), 500


@app.get("/api/data")
def api_data():
    s, e, err = _dates()
    if err:
        return jsonify(error=err), 400
    try:
        p = {"start": s, "end": e}
        summary = cached(("summary", s, e), lambda: _rows(Q.SUMMARY, p))
        detail = cached(("detail", s, e), lambda: _rows(Q.DETAIL, p))
        try:
            tags, tag_err = tag_index(), None
        except Exception as ex:  # GA4 side down: the ledger still loads, funnel columns show the error
            tags, tag_err = {}, str(ex)
        out = []
        for r in detail:
            d = {k: v for k, v in r.items() if k not in ("exp_ids", "journey_ids")}
            if tag_err:
                d["funnel"], d["fstage"], d["ftag_by"] = "", "", ""
            else:
                f, st, _sub, how = tag_for(r.get("exp_ids") or [], r.get("journey_ids") or [], tags)
                d["funnel"], d["fstage"], d["ftag_by"] = f, st, how
            out.append(d)
        return jsonify(summary=summary, detail=out, tag_error=tag_err)
    except Exception as ex:
        return jsonify(error=str(ex)), 500


@app.get("/api/trend")
def api_trend():
    s, e, err = _dates()
    if err:
        return jsonify(error=err), 400
    grain = request.args.get("grain", "DAY")
    if grain not in Q.GRAINS:
        return jsonify(error="grain must be DAY, WEEK(MONDAY) or MONTH"), 400
    if grain == "DAY" and (e - s).days > 400:
        grain = "WEEK(MONDAY)"
    try:
        return jsonify(rows=cached(("trend", s, e, grain), lambda: _rows(Q.trend(grain), {"start": s, "end": e})), grain=grain)
    except Exception as ex:
        return jsonify(error=str(ex)), 500


# ---------- TOF / MOF / BOF ----------
GA4_LOCATION = os.environ.get("GA4_LOCATION", "asia-south1")
TAGS_TTL = 6 * 3600
_pool = ThreadPoolExecutor(max_workers=6)
_FUNNEL = re.compile(r"(?:^|[_\-~])(tof|mof|bof)(?=[_\-~]|$)")
_STAGE = re.compile(r"(?:^|[_\-~])(pre|post|trans|transit)(?=[_\-~]|$)")
_STAGE_NAME = {"pre": "Pre", "post": "Post", "trans": "Transit", "transit": "Transit"}
_TAG_WORDS = {"tof", "mof", "bof", "pre", "post", "trans", "transit"}
NO_TAG, NO_STAGE = "No tag", "No stage"


def parse_tag(camp):
    """utm_campaign -> (funnel, stage, sub_tag, id-like tokens). Token order and separators vary:
    product_view_1_whatsapp_abndai9_~214q3h3_mof_pre_pdp, ~6nlqjs_welcome_journey_leg2_whatsapp_pre_tof_signup.
    A link without tof/mof/bof gets funnel "No tag"; without pre/post/trans gets stage "No stage"."""
    camp = (camp or "").lower()
    f = _FUNNEL.search(camp)
    s = _STAGE.search(camp)
    toks = [t for t in re.split(r"[_\-]+", camp) if t]
    sub = ""
    if f and len(toks) >= 2 and toks[-2].lstrip("~") in _TAG_WORDS and toks[-1] not in _TAG_WORDS and toks[-1].isalpha():
        sub = toks[-1]
    ids = {t for t in toks if len(t) >= 5 and any(ch.isdigit() for ch in t)}
    return f.group(1).upper() if f else NO_TAG, _STAGE_NAME[s.group(1)] if s else NO_STAGE, sub, ids


def _tag_index():
    """token (experiment_id or journey_id) -> the tag of the tagged campaign with most GA4 visits carrying it."""
    best = {}
    for r in _rows(Q.FUNNEL_TAGS, location=GA4_LOCATION):
        p = parse_tag(r["camp"])
        if p[0] == NO_TAG:
            continue
        for tok in p[3]:
            if tok not in best or r["sessions"] > best[tok][0]:
                best[tok] = (r["sessions"], p[:3])
    return best


def tag_index():
    return cached_ttl("f_tags", TAGS_TTL, _tag_index)


def tag_for(exp_ids, journey_ids, tags):
    """(funnel, stage, sub_tag, how) for a message or a journey/broadcast row."""
    hits = [tags[x] for x in exp_ids if x in tags]
    if hits:
        return max(hits)[1] + ("Exact",)
    hits = [tags[x] for x in journey_ids if x in tags]
    if hits:
        return max(hits)[1] + ("Same journey",)
    return NO_TAG, NO_STAGE, "", "No tag"


def funnel_rows(s, e):
    p = {"start": s, "end": e}
    f_we = _pool.submit(cached, ("f_we", s, e), lambda: _rows(Q.FUNNEL_WE, p))
    f_ga = _pool.submit(cached, ("f_ga", s, e), lambda: _rows(Q.FUNNEL_GA4, p, GA4_LOCATION))
    f_tags = _pool.submit(tag_index)
    we, ga, tags = f_we.result(), f_ga.result(), f_tags.result()

    msgs = {}  # one row per WebEngage message (experiment_id + channel); untagged ones go to the "No tag" tab
    for r in we:
        exp, jid = r.get("experiment_id") or "", r.get("journey_id") or ""
        funnel, stage, sub, how = tag_for([exp], [jid], tags)
        key = (exp, r["channel"])
        m = msgs.setdefault(key, {
            "funnel": funnel, "stage": stage, "sub_tag": sub, "match": how,
            "type": r["type"], "is_test": bool(r["is_test"]), "name": r["name"], "campaign": r["campaign"],
            "channel": r["channel"], "experiment_id": exp, "journey_id": jid,
            "sent": 0, "delivered": 0, "opened": 0, "clicked": 0,
            "sessions": 0, "users": 0, "page_views": 0, "atc": 0, "purchases": 0, "revenue": 0.0})
        for k in ("sent", "delivered", "opened", "clicked"):
            m[k] += r[k] or 0

    by_exp = {}
    for m in msgs.values():
        if m["experiment_id"]:
            by_exp.setdefault(m["experiment_id"], m)
    for r in ga:
        pt = parse_tag(r["camp"])
        hit = next((by_exp[t] for t in pt[3] if t in by_exp), None)
        if hit is None:  # visits from a link whose message sent nothing in this window (or has no WebEngage id)
            hit = msgs.setdefault(("ga:" + (r["camp"] or ""), ""), {
                "funnel": pt[0], "stage": pt[1], "sub_tag": pt[2], "match": "Visits only",
                "type": "Journey", "is_test": False, "name": "(not sent in this period)", "campaign": r["camp"] or "(no utm_campaign)",
                "channel": "", "experiment_id": "", "journey_id": "",
                "sent": 0, "delivered": 0, "opened": 0, "clicked": 0,
                "sessions": 0, "users": 0, "page_views": 0, "atc": 0, "purchases": 0, "revenue": 0.0})
        for k in ("sessions", "users", "page_views", "atc", "purchases", "revenue"):
            hit[k] += r[k] or 0
    return {"rows": list(msgs.values())}


def cached_ttl(key, ttl, fn):
    now = time.time()
    hit = _cache.get(key)
    if hit and now - hit[0] < ttl:
        return hit[1]
    val = fn()
    with _lock:
        _cache[key] = (now, val)
    return val


@app.get("/api/funnel")
def api_funnel():
    s, e, err = _dates()
    if err:
        return jsonify(error=err), 400
    try:
        return jsonify(**funnel_rows(s, e))
    except Exception as ex:
        return jsonify(error=str(ex)), 500


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", "8080")), debug=True)
