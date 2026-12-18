"""BigQuery SQL for the WebEngage Delivery Pulse dashboard.

All queries read lucirajewelry-prod.webengage.Webengage_Final and share one
classification: Journey vs Broadcast, a journey stage read from the journey name,
and an is_test flag. Failed is worked out in the page as sent - delivered.
"""

# Live table (refreshed daily) starts 2025-08-21. Earlier rows were copied once from the
# frozen asia-south1 Lucira_Prod.Webengage_Final into Webengage_Final_pre_20250821.
TABLE = ("(SELECT * FROM `lucirajewelry-prod.webengage.Webengage_Final` "
         "UNION ALL SELECT * FROM `lucirajewelry-prod.webengage.Webengage_Final_pre_20250821` "
         "WHERE event_date < DATE '2025-08-21')")

CHANNEL = ("CASE LOWER(channel) WHEN 'push_notification' THEN 'Push' WHEN 'email' THEN 'Email' "
           "WHEN 'sms' THEN 'SMS' WHEN 'whatsapp' THEN 'WhatsApp' WHEN 'rcs' THEN 'RCS' "
           "ELSE IFNULL(channel, 'Other') END")
SENT = "IFNULL(email_Sent,0)+IFNULL(push_sent,0)+IFNULL(sms_Sent,0)+IFNULL(whatsapp_sent,0)+IFNULL(rcs_sent,0)"
DELIV = "IFNULL(email_delivered,0)+IFNULL(push_Dlivered,0)+IFNULL(sms_Dlivered,0)+IFNULL(whatsapp_Delivered,0)+IFNULL(rcs_Delivered,0)"
OPEN = "IFNULL(Unique_email_open,0)+IFNULL(Unique_Impression,0)+IFNULL(whatsapp_read,0)+IFNULL(rcs_read,0)"
CLICK = "IFNULL(Unique_email_click,0)+IFNULL(Unique_push_click,0)+IFNULL(Unique_sms_click,0)+IFNULL(Unique_whatsapp_click,0)+IFNULL(Unique_RCS_Click,0)"

CLASSIFY = r"""c AS (
  SELECT *,
    IF(journey_title = 'ONE_TIME'
       OR REGEXP_CONTAINS(t, r'broadcast|\bcamp\b|emailer|\bwish\b|invite|reminder|\brem\b|launch|announcement')
       OR REGEXP_CONTAINS(IFNULL(journey_title, ''), r'\d{1,2}[-_ ]\d{1,2}[-_ ]\d{2,4}'), 'Broadcast', 'Journey') AS type,
    REGEXP_CONTAINS(t, r'(^| )test') AS is_test
  FROM b
), d AS (
  SELECT *,
    IF(type = 'Broadcast', 'Broadcast', CASE
      WHEN REGEXP_CONTAINS(t, r'cart abandon') THEN 'Cart Abandoned'
      WHEN REGEXP_CONTAINS(t, r'\batc\b|add to cart') THEN 'ATC'
      WHEN REGEXP_CONTAINS(t, r'check ?out|address selected') THEN 'Checkout'
      WHEN REGEXP_CONTAINS(t, r'payment') THEN 'Payment Page'
      WHEN REGEXP_CONTAINS(t, r'product ?view|producview|\bpdp\b') THEN 'PDP View'
      WHEN REGEXP_CONTAINS(t, r'price ?break ?up|size guide|engraving|pincode|notify me|catalog') THEN 'PDP Interaction'
      WHEN REGEXP_CONTAINS(t, r'page view') THEN 'Page View'
      WHEN REGEXP_CONTAINS(t, r'wishlist') THEN 'Wishlist'
      WHEN REGEXP_CONTAINS(t, r'welcome|sign ?up|newsletter|user profile|email contact|push subscribed') THEN 'Welcome & Signup'
      WHEN REGEXP_CONTAINS(t, r'order|review|insurance') THEN 'Post Purchase'
      WHEN REGEXP_CONTAINS(t, r'wallet|saving|nectar') THEN 'Wallet & Savings'
      WHEN REGEXP_CONTAINS(t, r'store visit') THEN 'Store Visit'
      ELSE 'Not Defined' END) AS category,
    IF(journey_title = 'ONE_TIME', IFNULL(campaign_name, '(unnamed broadcast)'), IFNULL(journey_title, '(no title)')) AS name
  FROM c
)"""


def _base(where, metrics, extra=""):
    return f"""WITH b AS (
  SELECT event_date, {CHANNEL} AS channel,{extra}
    TRIM(journey_title) AS journey_title, TRIM(campaign_name) AS campaign_name,
    LOWER(REGEXP_REPLACE(IFNULL(journey_title, ''), r'[^A-Za-z0-9]+', ' ')) AS t,
    {metrics}
  FROM {TABLE}
  WHERE {where}
), {CLASSIFY}"""


ALL_METRICS = f"{SENT} AS sent,\n    {DELIV} AS delivered,\n    {OPEN} AS opened,\n    {CLICK} AS clicked"
RANGE = "event_date BETWEEN @start AND @end"
RANGE_WITH_PREV = "event_date BETWEEN DATE_SUB(@start, INTERVAL DATE_DIFF(@end, @start, DAY) + 1 DAY) AND @end"

BOUNDS = f"SELECT CAST(MIN(event_date) AS STRING) AS min_date, CAST(MAX(event_date) AS STRING) AS max_date FROM {TABLE}"

SUMMARY = _base(RANGE_WITH_PREV, ALL_METRICS) + """
SELECT IF(event_date >= @start, 'cur', 'prev') AS period, type, category, is_test, channel,
  SUM(sent) AS sent, SUM(delivered) AS delivered, SUM(opened) AS opened, SUM(clicked) AS clicked
FROM d
GROUP BY period, type, category, is_test, channel
ORDER BY period, sent DESC"""

DETAIL = _base(RANGE, ALL_METRICS, extra="\n    LOWER(TRIM(journey_id)) AS journey_id, LOWER(TRIM(experiment_id)) AS experiment_id,") + """
SELECT type, category, is_test, name, channel,
  SUM(sent) AS sent, SUM(delivered) AS delivered, SUM(opened) AS opened, SUM(clicked) AS clicked,
  CAST(MIN(event_date) AS STRING) AS first_date, CAST(MAX(event_date) AS STRING) AS last_date,
  ARRAY_AGG(DISTINCT experiment_id IGNORE NULLS) AS exp_ids, ARRAY_AGG(DISTINCT journey_id IGNORE NULLS) AS journey_ids
FROM d
GROUP BY type, category, is_test, name, channel
HAVING SUM(d.sent) > 0 OR SUM(d.delivered) > 0
ORDER BY sent DESC"""

GRAINS = {"DAY": "DAY", "WEEK(MONDAY)": "WEEK(MONDAY)", "MONTH": "MONTH"}


# ---------- TOF / MOF / BOF funnel tabs ----------
# WebEngage_Final has no funnel column. The funnel tag (tof/mof/bof + pre/post/trans) is written into
# the link's utm_campaign, which only GA4 sees, together with the WebEngage journey_id and experiment_id.
# GA4 lives in asia-south1 and WebEngage_Final in US, so the two are joined in main.py, not in SQL.

# WebEngage sends per message (experiment_id) for the funnel tabs. US region.
FUNNEL_WE = _base(RANGE, ALL_METRICS, extra="\n    TRIM(journey_id) AS journey_id, TRIM(experiment_id) AS experiment_id,") + """
SELECT type, is_test, name, IFNULL(campaign_name, name) AS campaign, channel,
  LOWER(journey_id) AS journey_id, LOWER(experiment_id) AS experiment_id,
  SUM(sent) AS sent, SUM(delivered) AS delivered, SUM(opened) AS opened, SUM(clicked) AS clicked
FROM d
GROUP BY type, is_test, name, campaign, channel, journey_id, experiment_id
HAVING SUM(d.sent) > 0 OR SUM(d.delivered) > 0"""

# GA4 visits from WebEngage links, one row per session, built daily from analytics_478308692.events_*
# by the scheduled query webengage_ga4_sessions_daily (asia-south1, rebuilds the last 4 days each run).
# Reading this small table instead of the raw export keeps the funnel tab fast.
GA4_TABLE = "`lucirajewelry-prod.ga4_data.webengage_ga4_sessions`"
FUNNEL_TAG = r"(?:^|[_\-~])(tof|mof|bof)(?:[_\-~]|$)"

# Every funnel-tagged WebEngage utm_campaign GA4 has ever seen, with visits. Builds the
# experiment_id -> funnel map, so a message keeps its tag even in a window with no visits. asia-south1.
FUNNEL_TAGS = f"""SELECT utm_campaign AS camp, COUNT(*) AS sessions
FROM {GA4_TABLE}
WHERE funnel IS NOT NULL
GROUP BY camp"""

# Site visits from WebEngage links (tagged or not) in the window, and what those visits did. asia-south1.
FUNNEL_GA4 = f"""SELECT utm_campaign AS camp, COUNT(*) AS sessions, COUNT(DISTINCT user_pseudo_id) AS users,
  SUM(page_views) AS page_views, SUM(atc) AS atc, SUM(purchases) AS purchases, IFNULL(SUM(revenue), 0) AS revenue
FROM {GA4_TABLE}
WHERE event_date BETWEEN @start AND @end
GROUP BY camp"""


def trend(grain):
    g = GRAINS[grain]  # whitelisted, never user text
    return _base(RANGE, f"{SENT} AS sent,\n    {DELIV} AS delivered") + f"""
SELECT CAST(DATE_TRUNC(event_date, {g}) AS STRING) AS bucket, type, is_test, channel,
  SUM(sent) AS sent, SUM(delivered) AS delivered
FROM d
GROUP BY bucket, type, is_test, channel
ORDER BY bucket"""
