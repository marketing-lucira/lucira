"""BigQuery reads for the Returning Users dashboard.

Every number on the page comes from here. GA4 numbers come from
ga4_dashboard.returning_users_sessions (one row per GA4 session, kept fresh by the
scheduled query "Returning users sessions refresh", see sql/). Spend comes from the
ad-platform tables, deals from Zoho CDC.
"""
import datetime as dt
from concurrent.futures import ThreadPoolExecutor

from google.cloud import bigquery

PROJECT = "lucirajewelry-prod"
SESS = "`lucirajewelry-prod.ga4_dashboard.returning_users_sessions`"
DAILY_DAYS = 90

_client = None


def client():
    global _client
    if _client is None:
        _client = bigquery.Client(project=PROJECT, location="asia-south1")
    return _client


def run(sql, **params):
    qp = []
    for k, v in params.items():
        qp.append(bigquery.ScalarQueryParameter(k, "DATE" if isinstance(v, dt.date) else "STRING", v))
    job = client().query(sql, job_config=bigquery.QueryJobConfig(query_parameters=qp))
    out = []
    for row in job.result():
        d = {}
        for k, v in row.items():
            if isinstance(v, dt.date):
                v = v.isoformat()
            elif hasattr(v, "is_finite"):  # Decimal
                v = float(v)
            d[k] = v
        out.append(d)
    return out


def r1(v):
    return None if v is None else round(v, 1)


def pct(a, b, digits=1):
    return round(a / b * 100, digits) if a is not None and b else None


def chg(c, p):
    return round((c / p - 1) * 100, 1) if c is not None and p else None


# ---------------------------------------------------------------- daily

DAILY_SQL = f"""
SELECT date,
  COUNT(DISTINCT IF(is_returning, user_pseudo_id, NULL)) returning_users,
  COUNTIF(is_returning) sessions,
  SUM(IF(is_returning, product_views, 0)) product_views,
  SUM(IF(is_returning, add_to_cart, 0)) add_to_cart,
  SUM(IF(is_returning, begin_checkout, 0)) begin_checkout,
  SUM(IF(is_returning, purchases, 0)) purchases,
  ROUND(SUM(IF(is_returning, revenue, 0))) revenue,
  COUNT(DISTINCT user_pseudo_id) all_users,
  COUNT(*) all_sessions,
  SUM(product_views) all_product_views,
  SUM(add_to_cart) all_add_to_cart,
  SUM(begin_checkout) all_begin_checkout,
  SUM(purchases) all_purchases,
  ROUND(SUM(revenue)) all_revenue
FROM {SESS}
WHERE date >= DATE_SUB((SELECT MAX(date) FROM {SESS}), INTERVAL {DAILY_DAYS - 1} DAY)
GROUP BY date ORDER BY date
"""


def daily():
    rows = run(DAILY_SQL)
    for r in rows:
        r["returning_share_pct"] = pct(r["returning_users"], r["all_users"])
    return rows


# ---------------------------------------------------------------- totals

TOTALS_SQL = f"""
SELECT
  COUNT(DISTINCT IF(is_returning, user_pseudo_id, NULL)) returning_users,
  COUNTIF(is_returning) sessions,
  COUNTIF(is_returning AND engaged) engaged_sessions,
  SUM(IF(is_returning, product_views, 0)) product_views,
  SUM(IF(is_returning, add_to_cart, 0)) add_to_cart,
  SUM(IF(is_returning, begin_checkout, 0)) begin_checkout,
  SUM(IF(is_returning, purchases, 0)) purchases,
  ROUND(SUM(IF(is_returning, revenue, 0))) revenue,
  COUNT(DISTINCT user_pseudo_id) all_users,
  COUNT(*) all_sessions,
  SUM(product_views) all_product_views,
  SUM(add_to_cart) all_add_to_cart,
  SUM(begin_checkout) all_begin_checkout,
  SUM(purchases) all_purchases,
  ROUND(SUM(revenue)) all_revenue
FROM {SESS} WHERE date BETWEEN @f AND @t
"""

TOTAL_LABELS = [
    ("returning_users", "Returning users (unique)"), ("sessions", "Returning sessions"),
    ("engaged_sessions", "Engaged sessions"), ("product_views", "Product views"),
    ("add_to_cart", "Add to cart"), ("begin_checkout", "Begin checkout"), ("purchases", "Purchases"),
    ("revenue", "Revenue (INR)"), ("returning_share_pct", "Returning user % of all users"),
    ("engagement_rate_pct", "Engagement rate %"), ("all_users", "All users (unique)"),
    ("all_sessions", "All sessions"), ("all_product_views", "All product views"),
    ("all_add_to_cart", "All add to cart"), ("all_begin_checkout", "All begin checkout"),
    ("all_purchases", "All purchases"), ("all_revenue", "All revenue (INR)"),
]


def _tot(f, t):
    r = run(TOTALS_SQL, f=f, t=t)[0]
    r["returning_share_pct"] = pct(r["returning_users"], r["all_users"])
    r["engagement_rate_pct"] = pct(r["engaged_sessions"], r["sessions"])
    return r


# ---------------------------------------------------------------- sources

SOURCES_SQL = f"""
WITH s AS (
  SELECT *, LOWER(IFNULL(source, '(not set)')) src, LOWER(IFNULL(medium, '(not set)')) med
  FROM {SESS} WHERE is_returning AND date BETWEEN @pf AND @t
)
SELECT CONCAT(src, ' / ', med) source_medium,
  CASE
    WHEN src IN ('trigger', 'broadcast') OR med IN ('sms', 'whatsapp', 'push', 'email') THEN 'CRM'
    WHEN src = '(direct)' THEN 'Direct'
    WHEN src IN ('(not set)', 'data not available') OR med IN ('(not set)', 'data not available') THEN 'Unattributed'
    WHEN med IN ('organic', 'ai-assistant', 'social', 'shots', 'video') THEN 'Organic'
    WHEN med = 'referral' THEN 'Referral'
    WHEN med IN ('cpc', 'ppc', 'paid', 'display', 'retargeting', 'catalog', 'cpm', 'affiliate', 'paid_social', 'paidsocial')
      OR src IN ('criteo', 'rtbcom') THEN 'Paid'
    ELSE 'Referral' END channel_group,
  COUNT(DISTINCT IF(date >= @f, user_pseudo_id, NULL)) returning_users,
  COUNT(DISTINCT IF(date <= @pt, user_pseudo_id, NULL)) prev_users,
  COUNTIF(date >= @f) sessions,
  COUNTIF(date >= @f AND engaged) engaged,
  SUM(IF(date >= @f, product_views, 0)) product_views,
  SUM(IF(date >= @f, add_to_cart, 0)) add_to_cart,
  SUM(IF(date >= @f, begin_checkout, 0)) begin_checkout,
  SUM(IF(date >= @f, purchases, 0)) purchases,
  ROUND(SUM(IF(date >= @f, revenue, 0))) revenue
FROM s GROUP BY 1, 2
HAVING returning_users > 0
ORDER BY returning_users DESC LIMIT 80
"""


def sources(f, t, pf, pt):
    rows = run(SOURCES_SQL, f=f, t=t, pf=pf, pt=pt)
    for r in rows:
        r["change_pct"] = chg(r["returning_users"], r.pop("prev_users"))
        r["engagement_rate_pct"] = pct(r.pop("engaged"), r["sessions"])
    return rows


# ---------------------------------------------------------------- landing pages

LANDING_SQL = f"""
SELECT IFNULL(landing_page, '(not set)') landing_page,
  CASE
    WHEN landing_page IS NULL THEN 'Unknown'
    WHEN landing_page = '/' THEN 'Home'
    WHEN STARTS_WITH(landing_page, '/products/') THEN 'Product'
    WHEN STARTS_WITH(landing_page, '/collections/') THEN 'Collection'
    WHEN STARTS_WITH(landing_page, '/search') THEN 'Search'
    WHEN STARTS_WITH(landing_page, '/blogs/') THEN 'Blog'
    WHEN STARTS_WITH(landing_page, '/pages/') THEN 'Page'
    WHEN STARTS_WITH(landing_page, '/cart') OR STARTS_WITH(landing_page, '/checkout') THEN 'Cart / checkout'
    ELSE 'Other' END page_type,
  COUNT(DISTINCT user_pseudo_id) returning_users,
  COUNT(*) sessions,
  COUNTIF(engaged) engaged,
  SUM(add_to_cart) add_to_cart,
  SUM(purchases) purchases,
  ROUND(SUM(revenue)) revenue
FROM {SESS} WHERE is_returning AND date BETWEEN @f AND @t
GROUP BY 1, 2 ORDER BY returning_users DESC LIMIT 25
"""


def landing(f, t):
    rows = run(LANDING_SQL, f=f, t=t)
    for r in rows:
        r["engagement_rate_pct"] = pct(r.pop("engaged"), r["sessions"])
    return rows


# ---------------------------------------------------------------- new vs returning

NVR_SQL = f"""
SELECT IF(is_returning, 'Returning', 'New') segment,
  COUNT(DISTINCT user_pseudo_id) users, COUNT(*) sessions, COUNTIF(engaged) engaged,
  SUM(eng_msec) eng_msec, SUM(product_views) product_views, SUM(add_to_cart) add_to_cart,
  SUM(begin_checkout) begin_checkout, SUM(purchases) purchases, ROUND(SUM(revenue)) revenue
FROM {SESS} WHERE date BETWEEN @f AND @t GROUP BY 1
"""


def newvsreturning(f, t):
    rows = run(NVR_SQL, f=f, t=t)
    for r in rows:
        r["engagement_rate_pct"] = pct(r.pop("engaged"), r["sessions"])
        ms = r.pop("eng_msec") or 0
        r["eng_min_per_user"] = round(ms / 60000 / r["users"], 1) if r["users"] else None
    return rows


# ---------------------------------------------------------------- platforms and campaigns
# Platform of a session comes from its GA4 source / medium. Top-of-funnel campaigns
# (name contains "tof", and Criteo's Acquisition ad set) are left out everywhere.
# Rows are keyed so that GA4 sessions, spend and Zoho deals for the same campaign meet:
#   Google  campaign name (GA4 auto-tagging uses the Google Ads campaign name)
#   Meta    the ad name when a GA4 UTM campaign uses it, otherwise the Meta campaign name
#   Criteo  CartAbandoned / Rt ad sets, matched to the GA4 campaigns by name
#   RTB     one account, one row

PLAT_SQL = f"""
WITH ga AS (
  SELECT date, user_pseudo_id, add_to_cart, begin_checkout, purchases, revenue,
    IFNULL(campaign, '(not set)') campaign,
    CASE
      WHEN LOWER(source) = 'google' AND LOWER(medium) IN ('cpc', 'ppc', 'paid') THEN 'Google'
      WHEN LOWER(source) IN ('facebook', 'fb', 'ig', 'instagram', 'meta')
        AND LOWER(IFNULL(medium, '')) NOT IN ('referral', 'organic', 'social', '(not set)', 'data not available', '') THEN 'Meta'
      WHEN LOWER(source) = 'criteo' THEN 'Criteo'
      WHEN LOWER(source) IN ('rtbcom', 'rtbhouse') THEN 'RTB House'
    END platform
  FROM {SESS}
  WHERE is_returning AND date BETWEEN @pf AND @t
    AND NOT REGEXP_CONTAINS(LOWER(IFNULL(campaign, '')), r'tof')
),
gak AS (
  SELECT *, CASE platform
      WHEN 'Criteo' THEN IF(REGEXP_CONTAINS(LOWER(campaign), r'cartaband'), 'cartabandoned', IF(REGEXP_CONTAINS(LOWER(campaign), r'acqui'), 'acquisition', 'rt'))
      WHEN 'RTB House' THEN 'rtb'
      ELSE LOWER(TRIM(campaign)) END ckey
  FROM ga WHERE platform IS NOT NULL
),
ga_c AS (
  SELECT platform, ckey,
    ARRAY_AGG(campaign ORDER BY campaign LIMIT 1)[OFFSET(0)] ga_name,
    COUNT(DISTINCT IF(date >= @f, user_pseudo_id, NULL)) returning_users,
    COUNT(DISTINCT IF(date <= @pt, user_pseudo_id, NULL)) prev_users,
    COUNTIF(date >= @f) sessions,
    SUM(IF(date >= @f, add_to_cart, 0)) add_to_cart,
    SUM(IF(date >= @f, begin_checkout, 0)) begin_checkout,
    SUM(IF(date >= @f, purchases, 0)) purchases,
    SUM(IF(date >= @f, revenue, 0)) revenue
  FROM gak WHERE ckey != 'acquisition' GROUP BY 1, 2
),
ga_p AS (
  SELECT platform,
    COUNT(DISTINCT IF(date >= @f, user_pseudo_id, NULL)) returning_users,
    COUNT(DISTINCT IF(date <= @pt, user_pseudo_id, NULL)) prev_users
  FROM gak WHERE ckey != 'acquisition' GROUP BY 1
),
meta_utm AS (SELECT DISTINCT ckey FROM gak WHERE platform = 'Meta'),
gname AS (
  SELECT campaign_id, ANY_VALUE(campaign_name) campaign_name
  FROM `lucirajewelry-prod.google_ads.ads_Campaign_2348623547` GROUP BY 1
),
spend_rows AS (
  SELECT 'Google' platform, LOWER(TRIM(n.campaign_name)) ckey, n.campaign_name sp_name,
    SUM(s.metrics_cost_micros) / 1e6 spend, SUM(s.metrics_clicks) clicks, SUM(s.metrics_impressions) impressions
  FROM `lucirajewelry-prod.google_ads.p_ads_CampaignBasicStats_2348623547` s JOIN gname n USING (campaign_id)
  WHERE s.segments_date BETWEEN @f AND @t AND NOT REGEXP_CONTAINS(LOWER(n.campaign_name), r'tof')
  GROUP BY 1, 2, 3
  UNION ALL
  SELECT 'Meta', k, ANY_VALUE(nm), SUM(spends), SUM(link_clicks), SUM(impressions) FROM (
    SELECT IF(LOWER(TRIM(ad_name)) IN (SELECT ckey FROM meta_utm), LOWER(TRIM(ad_name)), LOWER(TRIM(campaign_name))) k,
      IF(LOWER(TRIM(ad_name)) IN (SELECT ckey FROM meta_utm), ad_name, campaign_name) nm,
      CAST(spends AS FLOAT64) spends, CAST(link_clicks AS INT64) link_clicks, CAST(impressions AS INT64) impressions
    FROM `lucirajewelry-prod.ds_imputed_reporting.meta_ad_lvl_spends`
    WHERE date BETWEEN @f AND @t
      AND NOT REGEXP_CONTAINS(LOWER(IFNULL(campaign_name, '')), r'tof')
      AND NOT REGEXP_CONTAINS(LOWER(IFNULL(ad_name, '')), r'tof')
  ) GROUP BY 1, 2
  UNION ALL
  SELECT 'Criteo', IF(Adset = 'CartAbandoned', 'cartabandoned', 'rt'), ANY_VALUE(Adset),
    SUM(SAFE_CAST(AdvertiserCost AS FLOAT64)), SUM(SAFE_CAST(Clicks AS INT64)), SUM(SAFE_CAST(Displays AS INT64))
  FROM `lucirajewelry-prod.criteo.advertiser_119792_report`
  WHERE SAFE_CAST(Day AS DATE) BETWEEN @f AND @t AND Adset != 'Acquisition'
  GROUP BY 1, 2
  UNION ALL
  SELECT 'RTB House', 'rtb', 'rtbcom-retargeting', SUM(cost), SUM(clicks), SUM(impressions)
  FROM `lucirajewelry-prod.rtb_house.daily_stats` WHERE day BETWEEN @f AND @t
),
deal_raw AS (
  SELECT id, ANY_VALUE(created_time) ct,
    ANY_VALUE(COALESCE(JSON_VALUE(data, '$.UTM_Campaign'), JSON_VALUE(SAFE.PARSE_JSON(JSON_VALUE(data)), '$.UTM_Campaign'))) camp,
    ANY_VALUE(LOWER(COALESCE(JSON_VALUE(data, '$.UTM_Source'), JSON_VALUE(SAFE.PARSE_JSON(JSON_VALUE(data)), '$.UTM_Source')))) src
  FROM `lucirajewelry-prod.zoho_crm.cdc_deals`
  WHERE created_time >= TIMESTAMP(DATE_SUB(@f, INTERVAL 1 DAY))
  GROUP BY id
),
deals AS (
  SELECT platform, ckey, ANY_VALUE(camp) dl_name, COUNT(*) deals FROM (
    SELECT camp, CASE
        WHEN src = 'google' THEN 'Google'
        WHEN src IN ('meta', 'facebook', 'fb', 'ig', 'instagram') THEN 'Meta'
        WHEN src = 'criteo' THEN 'Criteo'
        WHEN src IN ('rtbcom', 'rtbhouse') THEN 'RTB House' END platform,
      CASE
        WHEN src = 'criteo' THEN IF(REGEXP_CONTAINS(LOWER(camp), r'cartaband'), 'cartabandoned', IF(REGEXP_CONTAINS(LOWER(camp), r'acqui'), 'acquisition', 'rt'))
        WHEN src IN ('rtbcom', 'rtbhouse') THEN 'rtb'
        ELSE LOWER(TRIM(camp)) END ckey
    FROM deal_raw
    WHERE DATE(ct, 'Asia/Kolkata') BETWEEN @f AND @t AND camp IS NOT NULL
      AND NOT REGEXP_CONTAINS(LOWER(camp), r'tof')
  ) WHERE platform IS NOT NULL AND ckey != 'acquisition' GROUP BY 1, 2
),
keys AS (
  SELECT platform, ckey FROM ga_c UNION DISTINCT SELECT platform, ckey FROM spend_rows UNION DISTINCT SELECT platform, ckey FROM deals
)
SELECT 'campaign' level, k.platform, COALESCE(g.ga_name, s.sp_name, d.dl_name) campaign,
  g.returning_users, g.prev_users, g.sessions, g.add_to_cart, g.begin_checkout, g.purchases, g.revenue,
  s.spend, s.clicks, s.impressions, d.deals
FROM keys k
LEFT JOIN ga_c g USING (platform, ckey)
LEFT JOIN (SELECT platform, ckey, ANY_VALUE(sp_name) sp_name, SUM(spend) spend, SUM(clicks) clicks, SUM(impressions) impressions FROM spend_rows GROUP BY 1, 2) s USING (platform, ckey)
LEFT JOIN deals d USING (platform, ckey)
UNION ALL
SELECT 'platform', platform, NULL, returning_users, prev_users, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL FROM ga_p
"""

PLATFORMS = ["Google", "Meta", "Criteo", "RTB House"]


def platforms_and_campaigns(f, t, pf, pt):
    rows = run(PLAT_SQL, f=f, t=t, pf=pf, pt=pt)
    users = {r["platform"]: r for r in rows if r["level"] == "platform"}
    camps = []
    for r in rows:
        if r["level"] != "campaign":
            continue
        if not (r["returning_users"] or r["spend"] or r["deals"]):
            continue
        n = lambda k: r[k] or 0
        spend = round(r["spend"]) if r["spend"] is not None else None
        rev = round(n("revenue"))
        camps.append({
            "platform": r["platform"], "campaign": r["campaign"] or "(not set)",
            "returning_users": n("returning_users"), "sessions": n("sessions"),
            "users_change_pct": chg(r["returning_users"], r["prev_users"]),
            "add_to_cart": n("add_to_cart"), "begin_checkout": n("begin_checkout"),
            "deals": n("deals"), "purchases": n("purchases"), "revenue": rev,
            "spend": spend, "clicks": r["clicks"], "impressions": r["impressions"],
            "ctr_pct": pct(r["clicks"], r["impressions"], 2),
            "roas": round(rev / spend, 2) if spend else None,
        })
    plats = []
    for p in PLATFORMS:
        cs = [c for c in camps if c["platform"] == p]
        if not cs:
            continue
        s = lambda k: sum((c[k] or 0) for c in cs)
        spend, clicks, imp, rev = s("spend"), s("clicks"), s("impressions"), s("revenue")
        u = users.get(p, {})
        plats.append({
            "platform": p, "campaigns": len(cs),
            "returning_users": u.get("returning_users") or 0, "sessions": s("sessions"),
            "users_change_pct": chg(u.get("returning_users"), u.get("prev_users")),
            "add_to_cart": s("add_to_cart"), "begin_checkout": s("begin_checkout"), "deals": s("deals"),
            "purchases": s("purchases"), "revenue": rev, "spend": spend, "clicks": clicks, "impressions": imp,
            "cpc": round(spend / clicks, 2) if clicks else None,
            "ctr_pct": pct(clicks, imp, 2),
            "roas": round(rev / spend, 2) if spend else None,
        })
    return plats, camps


# ---------------------------------------------------------------- one call per date range

def _d(s):
    return dt.date.fromisoformat(s)


def range_data(f, t):
    f, t = _d(f), _d(t)
    if f > t:
        f, t = t, f
    n = (t - f).days + 1
    pt = f - dt.timedelta(days=1)
    pf = f - dt.timedelta(days=n)
    l7f = t - dt.timedelta(days=6)  # always the 7 days ending on the range end, even for a 1-day range
    l7n = (t - l7f).days + 1
    l7pt = l7f - dt.timedelta(days=1)
    l7pf = l7f - dt.timedelta(days=l7n)
    with ThreadPoolExecutor(max_workers=8) as ex:
        jobs = {
            "cur": ex.submit(_tot, f, t),
            "prev": ex.submit(_tot, pf, pt),
            "sources": ex.submit(sources, f, t, pf, pt),
            "landing": ex.submit(landing, f, t),
            "nvr": ex.submit(newvsreturning, f, t),
            "plat": ex.submit(platforms_and_campaigns, f, t, pf, pt),
            "plat7": ex.submit(platforms_and_campaigns, l7f, t, l7pf, l7pt),
        }
        res = {k: v.result() for k, v in jobs.items()}
    cur, prev = res["cur"], res["prev"]
    totals = [{"metric": m, "label": lab, "current": cur.get(m), "previous": prev.get(m)} for m, lab in TOTAL_LABELS]
    plats, camps = res["plat"]
    plats7, camps7 = res["plat7"]
    return {
        "window": {"from": f.isoformat(), "to": t.isoformat(), "days": n,
                   "prev_from": pf.isoformat(), "prev_to": pt.isoformat(),
                   "l7_from": l7f.isoformat(), "l7_to": t.isoformat(), "l7_days": l7n},
        "totals": totals, "sources": res["sources"], "landing": res["landing"],
        "newvsreturning": res["nvr"], "platforms": plats, "campaigns": camps,
        "platforms7": plats7, "campaigns7": camps7,
    }
