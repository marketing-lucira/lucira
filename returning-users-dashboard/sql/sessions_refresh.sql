-- Scheduled refresh: rebuilds the last 4 days (GA4 keeps updating a day's export for up to 72 hours).
DECLARE cutoff DATE DEFAULT DATE_SUB(CURRENT_DATE('Asia/Kolkata'), INTERVAL 4 DAY);
DELETE FROM `lucirajewelry-prod.ga4_dashboard.returning_users_sessions` WHERE date >= cutoff;
INSERT INTO `lucirajewelry-prod.ga4_dashboard.returning_users_sessions`
SELECT * FROM (
WITH e AS (
  SELECT PARSE_DATE('%Y%m%d', event_date) d, user_pseudo_id u, event_name, event_timestamp ts,
    (SELECT value.int_value FROM UNNEST(event_params) WHERE key = 'ga_session_id') sid,
    (SELECT value.int_value FROM UNNEST(event_params) WHERE key = 'ga_session_number') sn,
    (SELECT COALESCE(value.string_value, CAST(value.int_value AS STRING)) FROM UNNEST(event_params) WHERE key = 'session_engaged') se,
    (SELECT value.int_value FROM UNNEST(event_params) WHERE key = 'engagement_time_msec') et,
    IF(event_name = 'page_view', (SELECT value.string_value FROM UNNEST(event_params) WHERE key = 'page_location'), NULL) loc,
    session_traffic_source_last_click.cross_channel_campaign cc,
    IF(event_name = 'purchase', ecommerce.purchase_revenue, NULL) rev
  FROM `lucirajewelry-prod.analytics_478308692.events_*`
  WHERE _TABLE_SUFFIX BETWEEN FORMAT_DATE('%Y%m%d', DATE_SUB(cutoff, INTERVAL 1 DAY)) AND '20991231'
)
SELECT
  MIN(d) AS date,
  u AS user_pseudo_id,
  sid AS ga_session_id,
  IFNULL(MAX(sn), 1) > 1 AS is_returning,
  IFNULL(LOGICAL_OR(se = '1'), FALSE) AS engaged,
  SUM(IFNULL(et, 0)) AS eng_msec,
  ARRAY_AGG(cc.source IGNORE NULLS ORDER BY ts LIMIT 1)[SAFE_OFFSET(0)] AS source,
  ARRAY_AGG(cc.medium IGNORE NULLS ORDER BY ts LIMIT 1)[SAFE_OFFSET(0)] AS medium,
  ARRAY_AGG(cc.campaign_name IGNORE NULLS ORDER BY ts LIMIT 1)[SAFE_OFFSET(0)] AS campaign,
  ARRAY_AGG(cc.primary_channel_group IGNORE NULLS ORDER BY ts LIMIT 1)[SAFE_OFFSET(0)] AS ga4_channel,
  ARRAY_AGG(REGEXP_EXTRACT(loc, r'^https?://[^/]+(/[^?#]*)') IGNORE NULLS ORDER BY ts LIMIT 1)[SAFE_OFFSET(0)] AS landing_page,
  COUNTIF(event_name = 'view_item') AS product_views,
  COUNTIF(event_name = 'add_to_cart') AS add_to_cart,
  COUNTIF(event_name = 'begin_checkout') AS begin_checkout,
  COUNTIF(event_name = 'purchase') AS purchases,
  SUM(IFNULL(rev, 0)) AS revenue
FROM e
WHERE sid IS NOT NULL
GROUP BY u, sid
) WHERE date >= cutoff;
