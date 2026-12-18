"""SKU 360 Dashboard - Cloud Run service.

Serves the page plus JSON endpoints that read BigQuery live.
  /api/home              top SKUs and weakest health scores (all-SKU table, cached 3 h)
  /api/search?q=         SKU / name / tag-code search over the same table
  /api/sku?code=         everything about one SKU (cached 15 min per SKU)
Access: one shared HTTP Basic login (DASH_USER / DASH_PASS), same pattern as Store360.
"""
import datetime as dt
import decimal
import gzip
import hmac
import json
import os
import re
import statistics
import threading
import time
from concurrent.futures import ThreadPoolExecutor

from flask import Flask, Response, jsonify, request, send_from_directory
from google.cloud import bigquery

import sql as Q

HERE = os.path.dirname(os.path.abspath(__file__))
TTL = int(os.environ.get("CACHE_TTL_SEC", "900"))
BENCH_TTL = int(os.environ.get("BENCH_TTL_SEC", "10800"))
USER, PASSWORD = os.environ.get("DASH_USER", ""), os.environ.get("DASH_PASS", "")
PROJECT = os.environ.get("BQ_PROJECT", "lucirajewelry-prod")

app = Flask(__name__)
_client = None
_cache = {}
_lock = threading.Lock()
_pool = ThreadPoolExecutor(max_workers=14)


def client():
    global _client
    if _client is None:
        _client = bigquery.Client(project=PROJECT, location="asia-south1")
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
    return Response("Login required", 401, {"WWW-Authenticate": 'Basic realm="Lucira SKU 360"'})


def _clean(v):
    if isinstance(v, (dt.date, dt.datetime)):
        return v.isoformat()
    if isinstance(v, decimal.Decimal):
        return float(v)
    return v


def _rows(sql, params=None):
    cfg = bigquery.QueryJobConfig(
        query_parameters=[bigquery.ScalarQueryParameter(k, "STRING", v) for k, v in (params or {}).items()],
        labels={"app": "sku-360"},
    )
    return [{k: _clean(v) for k, v in r.items()} for r in client().query(sql, job_config=cfg).result(timeout=240)]


def cached(key, fn, ttl=TTL):
    now = time.time()
    hit = _cache.get(key)
    if hit and now - hit[0] < ttl:
        return hit[1]
    val = fn()
    with _lock:
        _cache[key] = (now, val)
        if len(_cache) > 400:
            for k in sorted(_cache, key=lambda k: _cache[k][0])[:150]:
                _cache.pop(k, None)
    return val


def bench():
    def build():
        rows = _rows(Q.BENCH)
        for r in rows:
            r["s_health"] = health(r)
        by = {r["code"]: r for r in rows}
        cats = {}
        for r in rows:
            cats.setdefault(r["category"], []).append(r)
        stats = {}
        for c, rs in cats.items():
            m = [x["margin"] for x in rs if x["margin"] is not None and x["u365"] and -1 < x["margin"] < 1]
            rr = [x["ret_rate"] for x in rs if x["ret_rate"] is not None and x["u365"]]
            cv = [x["a90"] / x["v90"] for x in rs if x["v90"] and x["v90"] >= 20]
            stats[c] = {
                "skus": len(rs),
                "margin_median": statistics.median(m) if m else None,
                "return_rate_avg": sum(rr) / len(rr) if rr else None,
                "atc_rate_median": statistics.median(cv) if cv else None,
                "net365": sum(max(x["net365"] or 0, 0) for x in rs),
            }
        tags = {t["tag"]: t["code"] for t in _rows(Q.TAGS)}
        stores = {}
        for s in _rows(Q.STORE_NAMES):
            m = re.search(r"\(([^)]+)\)", s["company_name"] or "")
            stores[s["company_code"]] = m.group(1) if m else (s["company_name"] or s["company_code"])
        stores["HO"] = "Head office"
        stores["?"] = "Other documents"
        try:
            live_at = client().get_table(Q.LIVE.strip("`")).modified.isoformat()
        except Exception:
            live_at = None
        return {"rows": rows, "by": by, "cats": stats, "tags": tags, "stores": stores, "live_at": live_at,
                "built": dt.datetime.utcnow().isoformat() + "Z"}
    return cached("bench", build, BENCH_TTL)


def health(r):
    """0-100 against the SKU's own category. Spec weights; rating has no source yet, so its 10% is spread over the rest."""
    parts = [(0.25, r.get("s_sales")), (0.20, r.get("s_margin")), (0.20, r.get("s_stock")),
             (0.15, r.get("s_returns")), (0.10, r.get("s_repeat"))]
    if not r.get("u365"):
        parts = [(0.25, r.get("s_sales")), (0.20, r.get("s_stock"))]
    got = [(w, v) for w, v in parts if v is not None]
    tot = sum(w for w, _ in got)
    return round(sum(w * v for w, v in got) / tot) if tot else None


def _slim(r):
    return {k: r.get(k) for k in ("code", "name", "category", "img", "u365", "net365", "u90", "on_hand", "v90", "abc", "s_health", "cover_days", "margin", "bs")}


@app.get("/")
def index():
    resp = send_from_directory(os.path.join(HERE, "static"), "index.html")
    resp.headers["Cache-Control"] = "no-cache"
    return resp


@app.get("/static/<path:p>")
def static_files(p):
    return send_from_directory(os.path.join(HERE, "static"), p)


@app.get("/healthz")
def healthz():
    return "ok"


def _err(ex):
    return jsonify(error=str(ex)), 500


@app.get("/api/home")
def api_home():
    try:
        b = bench()
        rows = b["rows"]
        top = sorted(rows, key=lambda r: -(r["net365"] or 0))[:24]
        weak = sorted([r for r in rows if r["s_health"] is not None and (r["on_hand"] or 0) > 0],
                      key=lambda r: r["s_health"])[:12]
        risk = sorted([r for r in rows if (r["u90"] or 0) >= 3 and r["cover_days"] is not None and r["cover_days"] < 21],
                      key=lambda r: r["cover_days"])[:12]
        return jsonify(top=[_slim(r) for r in top], weak=[_slim(r) for r in weak], risk=[_slim(r) for r in risk],
                       totals={"skus": len(rows), "stocked": sum(1 for r in rows if (r["on_hand"] or 0) > 0),
                               "selling": sum(1 for r in rows if (r["u365"] or 0) > 0),
                               "pieces": sum(r["on_hand"] or 0 for r in rows)},
                       built=b["built"])
    except Exception as ex:
        return _err(ex)


LIST_COLS = ("code", "name", "category", "sub_category", "img", "purity", "u365", "net365", "u90", "on_hand",
             "v90", "abc", "s_health", "cover_days", "margin", "ret_rate", "cat_rank", "cat_n", "bs", "metal", "gender")


@app.get("/api/list")
def api_list():
    """Every SKU in the bench, as column arrays, gzipped. The page filters and sorts it in the browser."""
    try:
        b = bench()

        def build():
            def v(x):
                return round(x, 4) if isinstance(x, float) else x
            body = json.dumps({"cols": LIST_COLS, "rows": [[v(r.get(c)) for c in LIST_COLS] for r in b["rows"]],
                               "built": b["built"], "live_at": b["live_at"]}, separators=(",", ":")).encode()
            return gzip.compress(body, 6)
        z = cached(("list", b["built"]), build, BENCH_TTL)
        if "gzip" in (request.headers.get("Accept-Encoding") or ""):
            return Response(z, 200, {"Content-Type": "application/json", "Content-Encoding": "gzip", "Vary": "Accept-Encoding"})
        return Response(gzip.decompress(z), 200, {"Content-Type": "application/json"})
    except Exception as ex:
        return _err(ex)


TOL_COLS = ("code", "name", "cat", "m0", "m1", "m2", "in_s", "s0", "s1", "s2", "n_grn", "g_pcs", "a0", "a1", "a2",
            "lo0", "hi0", "lo1", "hi1", "lo2", "hi2", "last_grn", "plo", "phi", "oh", "sold", "sync")


@app.get("/api/tolerance")
def api_tolerance():
    """Master vs Shopify vs received weights for every SKU, as column arrays, gzipped. The page classifies them."""
    try:
        def build():
            jr, jg = _pool.submit(_rows, Q.TOLERANCE), _pool.submit(_rows, Q.TOL_GRN)
            rows, grns = jr.result(), jg.result()

            def v(x):
                if isinstance(x, bool):
                    return 1 if x else 0
                return round(x, 4) if isinstance(x, float) else x
            gcols = ("code", "doc", "line_no", "d", "p", "nw", "dw", "dp", "vendor", "n_s", "n_i", "out_doc")
            body = json.dumps({"cols": TOL_COLS, "rows": [[v(r.get(c)) for c in TOL_COLS] for r in rows],
                               "gcols": gcols, "grows": [[v(r.get(c)) for c in gcols] for r in grns],
                               "built": dt.datetime.utcnow().isoformat() + "Z"}, separators=(",", ":")).encode()
            return gzip.compress(body, 6)
        z = cached("tolerance", build, BENCH_TTL)
        if "gzip" in (request.headers.get("Accept-Encoding") or ""):
            return Response(z, 200, {"Content-Type": "application/json", "Content-Encoding": "gzip", "Vary": "Accept-Encoding"})
        return Response(gzip.decompress(z), 200, {"Content-Type": "application/json"})
    except Exception as ex:
        return _err(ex)


@app.get("/api/images")
def api_images():
    """Up to 12 product photos whose SKU starts with q (Tolerance tab filter)."""
    q = re.sub(r"[^A-Z0-9.\-]", "", (request.args.get("q") or "").strip().upper().split(" ")[0])[:40]
    if len(q) < 3:
        return jsonify(rows=[])
    try:
        return jsonify(rows=cached(("img", q), lambda: _rows(Q.IMAGES, {"q": q}), BENCH_TTL))
    except Exception as ex:
        return _err(ex)


@app.get("/api/search")
def api_search():
    q = (request.args.get("q") or "").strip().upper()
    if len(q) < 2:
        return jsonify(rows=[])
    try:
        b = bench()
        hits = []
        if q in b["tags"]:
            r = b["by"].get(b["tags"][q])
            if r:
                hits.append(dict(_slim(r), via_tag=q))
        words = q.split()
        for r in b["rows"]:
            hay = (r["code"] + " " + (r["name"] or "")).upper()
            if all(w in hay for w in words):
                hits.append(_slim(r))
        hits.sort(key=lambda r: (0 if r.get("via_tag") else 1, 0 if r["code"].upper().startswith(q) else 1, -(r["net365"] or 0), -(r["v90"] or 0)))
        return jsonify(rows=hits[:15])
    except Exception as ex:
        return _err(ex)


@app.get("/api/sku")
def api_sku():
    code = (request.args.get("code") or "").strip()
    if not code or len(code) > 80:
        return jsonify(error="Give a SKU code"), 400
    try:
        b = bench()
        if code.upper() in b["tags"]:
            code = b["tags"][code.upper()]
        else:
            m = {k.upper(): k for k in b["by"]}
            code = m.get(code.upper(), code)

        def build():
            p = {"code": code}
            jobs = {k: _pool.submit(_rows, getattr(Q, k), p) for k in
                    ("MASTER", "ITEM", "VENDOR", "SALES_LINES", "FUNNEL", "STOCK", "LIVE_STOCK", "GRN_WEIGHTS", "PURCHASE", "SCANS", "CUSTOMERS", "TOGETHER",
                     "GA4_PDP", "SALE_TRACE", "FAMILY")}
            out = {k.lower(): f.result() for k, f in jobs.items()}
            return out
        data = cached(("sku", code), build)
        if not (data["sales_lines"] or data["stock"] or data["live_stock"] or data["funnel"] or data["master"] or data["item"]):
            return jsonify(error=f"No data found for {code}. Check the code, or search by name."), 404
        row = b["by"].get(code)
        cat = row["category"] if row else None
        peers = sorted([r for r in b["rows"] if cat and r["category"] == cat and r["code"] != code],
                       key=lambda r: (-(r["net365"] or 0), -(r["v90"] or 0)))[:8]
        return jsonify(code=code, bench=row, cat=b["cats"].get(cat) if cat else None, stores=b["stores"],
                       peers=[_slim(r) for r in peers], live_at=b["live_at"],
                       today=dt.datetime.utcnow().astimezone(dt.timezone(dt.timedelta(hours=5, minutes=30))).date().isoformat(),
                       **data)
    except Exception as ex:
        return _err(ex)


SOURCE_TABLES = (
    "sales_dashboard.sales_reporting", "vendor_intelligence.vendor_sku_performance_daily",
    "vendor_intelligence.vendor_sku_mapping", "ornaverse_erp_inventory.stock_journal",
    "ornaverse_erp_master.items", "ornaverse_erp_master.party", "ga4_data.product_master_ga4",
    "purchase.order", "purchase.order_items", "Pos.estimation_item_scan",
    "ds_imputed_reporting.Live_inventory", "ornaverse_erp_administration.stock_in_Store",
    "ga4_data.ga4_data", "ds_imputed_reporting.product_view_table_components_unnested",
)


@app.get("/api/sources")
def api_sources():
    """Last change time and row count of every table the page reads (BigQuery metadata only, no query cost)."""
    def build():
        def one(t):
            try:
                tb = client().get_table(f"{PROJECT}.{t}")
                return {"table": t, "modified": tb.modified.isoformat() if tb.modified else None, "rows": tb.num_rows}
            except Exception as ex:
                return {"table": t, "error": str(ex)[:200]}
        return list(_pool.map(one, SOURCE_TABLES))
    try:
        return jsonify(rows=cached("sources", build, 600))
    except Exception as ex:
        return _err(ex)


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", "8080")), debug=True)
