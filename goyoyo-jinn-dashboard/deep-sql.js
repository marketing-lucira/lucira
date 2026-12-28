// SQL for the Product deep dive (A–D). Used by add-deep.js (queries.json) and server.js (customer search).
const POS = '`lucirajewelry-prod.ornaverse_erp_administration.Sales_overview_table`';
const JINN = '`lucirajewelry-prod.jinn.conversation_reasons`';
const STORE = `CASE company_code
    WHEN 'PV1' THEN 'Paschim Vihar, New Delhi' WHEN 'MAL' THEN 'Malleshwaram, Bengaluru'
    WHEN 'N18' THEN 'Noida' WHEN 'LPN' THEN 'Lajpat Nagar, New Delhi'
    WHEN 'BO1' THEN 'Borivali' WHEN 'FCS' THEN 'Chembur' WHEN 'CS1' THEN 'Chembur'
    WHEN 'PN1' THEN 'JM Road, Pune' WHEN 'FHY' THEN 'Somajiguda, Hyderabad'
    WHEN 'HSR' THEN 'HSR Layout, Bengaluru' WHEN 'KON' THEN 'KON, Hyderabad' ELSE company_code END`;
// Name -> tokens of 3+ letters, without titles (Ma'am, Sir, Mr, Mrs ...) and Jinn's "Unknown (M)".
const toks = (col) => `ARRAY(SELECT t FROM UNNEST(SPLIT(TRIM(REGEXP_REPLACE(REGEXP_REPLACE(LOWER(IFNULL(${col}, '')),
    r"ma'?am|madam|\\bsir\\b|\\bmrs?\\b|\\bms\\b|\\bmiss\\b|\\bdr\\b|\\bji\\b|\\(m\\)|\\(f\\)|unknown|customer", ' '), r'[^a-z]+', ' ')), ' ')) t WHERE LENGTH(t) >= 3)`;
// Jinn store -> POS company codes of the same store
const FAMILY = `CASE company_code WHEN 'BO1' THEN 'Borivali' WHEN 'FCS' THEN 'Chembur' WHEN 'CS1' THEN 'Chembur' END`;

// One row per POS line (deduped), every store, up to @date_to (or no limit when upTo is false).
const lines = (upTo = true) => `L AS (
  SELECT RIGHT(REGEXP_REPLACE(IFNULL(Cus_mobile, ''), r'\\D', ''), 10) AS mob, party_name, document_no AS bill, Transaction_Date AS d,
    SAFE.PARSE_DATETIME('%d-%m-%Y %H:%M:%S', document_date) AS ts, company_code, ${STORE} AS store,
    IFNULL(type_name, 'Other') AS cat, IFNULL(sub_category, 'Other') AS sub, IFNULL(style_name, Item_name) AS item,
    CASE WHEN IFNULL(diamond_pieces, 0) > 0 THEN 'Diamond' WHEN REGEXP_CONTAINS(LOWER(IFNULL(type_name, '')), 'coin') THEN 'Gold coin'
      ELSE IFNULL(metal_name, 'Other') END AS kind,
    IFNULL(gross_amount, 0) AS amt, IFNULL(discount, 0) + IFNULL(additional_discount, 0) AS disc,
    IFNULL(Price_Range, 'Unknown') AS band, IFNULL(customer_type, 'Unknown') AS customer_type, image_url
  FROM ${POS}
  WHERE Channel = 'Store'${upTo ? ' AND Transaction_Date <= @date_to' : ''}
  QUALIFY ROW_NUMBER() OVER (PARTITION BY document_no, item_line_no ORDER BY Transaction_Date) = 1)`;

// Purchase occasions: one per customer per day, with the day's biggest category.
const occasions = `B AS (
  SELECT mob, bill, d, SUM(IF(amt > 0, amt, 0)) AS amt, ARRAY_AGG(cat ORDER BY amt DESC LIMIT 1)[OFFSET(0)] AS cat
  FROM L WHERE mob != '' GROUP BY mob, bill, d HAVING amt > 0),
O AS (
  SELECT mob, d, SUM(amt) AS amt, ARRAY_AGG(cat ORDER BY amt DESC LIMIT 1)[OFFSET(0)] AS cat FROM B GROUP BY mob, d),
S AS (
  SELECT *, ROW_NUMBER() OVER w AS seq, COUNT(*) OVER (PARTITION BY mob) AS occ,
    LEAD(cat) OVER w AS nxt_cat, DATE_DIFF(LEAD(d) OVER w, d, DAY) AS gap
  FROM O WINDOW w AS (PARTITION BY mob ORDER BY d))`;

const Q = {};

// A. Jinn visits with what was asked, try-on and stock gap (date range)
Q.pd_ask = `SELECT conversation_id, CAST(visit_date AS STRING) AS visit_date, store, primary_ask, is_converted, include_in_analysis,
  gap_not_tried_on, stock_gap_type, customer_reason
FROM ${JINN}
WHERE visit_date BETWEEN @date_from AND @date_to`;

// A + C. POS mix for the dates: store, new/repeat, category, kind, price band
Q.pd_mix = `WITH ${lines()}
SELECT store, customer_type, cat, kind, band,
  COUNT(DISTINCT IF(amt > 0, bill, NULL)) AS bills, COUNTIF(amt > 0) AS pieces, SUM(IF(amt > 0, amt, 0)) AS paid,
  COUNT(DISTINCT IF(amt > 0, mob, NULL)) AS customers
FROM L WHERE d >= GREATEST(@date_from, (SELECT LEAST((SELECT MIN(visit_date) FROM \`lucirajewelry-prod.jinn.conversation_reasons\`), (SELECT MIN(interaction_date) FROM \`lucirajewelry-prod.goyoyo.loss_log\`))))
GROUP BY 1, 2, 3, 4, 5`;

// C. What repeat customers buy next (all stores, full history up to @date_to)
Q.pd_next = `WITH ${lines()}, ${occasions}
SELECT cat AS from_cat, nxt_cat AS to_cat, COUNT(*) AS n, APPROX_QUANTILES(gap, 2)[OFFSET(1)] AS med_gap
FROM S WHERE nxt_cat IS NOT NULL GROUP BY 1, 2`;

// C. Repeat summary (all stores, full history up to @date_to)
Q.pd_rep = `WITH ${lines()}, ${occasions}
SELECT COUNT(DISTINCT mob) AS customers, COUNT(DISTINCT IF(occ >= 2, mob, NULL)) AS repeat_customers,
  APPROX_QUANTILES(gap, 2 IGNORE NULLS)[OFFSET(1)] AS med_gap,
  AVG(IF(seq = 1, amt, NULL)) AS avg_first, AVG(IF(seq > 1, amt, NULL)) AS avg_repeat,
  COUNTIF(gap <= 30) AS g30, COUNTIF(gap BETWEEN 31 AND 90) AS g90, COUNTIF(gap BETWEEN 91 AND 180) AS g180,
  COUNTIF(gap > 180) AS gmore, COUNTIF(seq > 1) AS repeat_occasions, MIN(d) AS since
FROM S`;

// C. Month by category (all stores, 24 months up to @date_to)
Q.pd_month = `WITH ${lines()}
SELECT FORMAT_DATE('%Y-%m', d) AS month, cat, COUNTIF(amt > 0) AS pieces, SUM(IF(amt > 0, amt, 0)) AS paid,
  COUNT(DISTINCT IF(amt > 0, bill, NULL)) AS bills
FROM L WHERE d > DATE_SUB(@date_to, INTERVAL 24 MONTH)
GROUP BY 1, 2`;

// D. Jinn visits that didn't convert: did a customer with the same name buy afterwards?
// Full name (2+ words) may match any store; a single first name must match the same store.
Q.pd_later = `WITH ${lines(false)},
V AS (
  SELECT conversation_id, visit_date, start_time_ist, store, associate, customer_name, primary_ask, customer_reason, est_value_inr,
    ${toks('customer_name')} AS tk
  FROM ${JINN}
  WHERE visit_date BETWEEN @date_from AND @date_to AND include_in_analysis AND NOT is_converted),
P AS (
  SELECT mob, bill, d, MIN(ts) AS ts, ANY_VALUE(company_code) AS company_code, ANY_VALUE(store) AS store, ANY_VALUE(party_name) AS party_name,
    SUM(IF(amt > 0, amt, 0)) AS amt, STRING_AGG(DISTINCT sub, ', ') AS items, ANY_VALUE(${FAMILY}) AS fam,
    ANY_VALUE(${toks('party_name')}) AS tk
  FROM L WHERE mob != '' GROUP BY mob, bill, d HAVING amt > 0),
M AS (
  SELECT v.conversation_id, p.*, IF(ARRAY_LENGTH(v.tk) >= 2, 'Full name', 'First name, same store') AS how,
    DATE_DIFF(p.d, v.visit_date, DAY) AS days_after
  FROM V v CROSS JOIN P p
  WHERE ARRAY_LENGTH(v.tk) >= 1 AND p.ts >= v.start_time_ist
   AND (SELECT COUNT(*) FROM UNNEST(v.tk) t WHERE t IN UNNEST(p.tk)) = ARRAY_LENGTH(v.tk)
   AND (ARRAY_LENGTH(v.tk) >= 2 OR p.fam = v.store))
SELECT v.conversation_id, CAST(v.visit_date AS STRING) AS visit_date, v.store, v.associate, v.customer_name, v.primary_ask,
  v.customer_reason, v.est_value_inr, ARRAY_LENGTH(v.tk) >= 1 AS named,
  m.how, CAST(m.d AS STRING) AS bought_on, m.days_after, m.store AS bought_store, m.amt AS bought_amt, m.items AS bought_items,
  m.party_name AS pos_name, IF(m.mob IS NULL, NULL, CONCAT('xxxxxx', RIGHT(m.mob, 4))) AS mob_masked,
  (SELECT COUNT(*) FROM M m2 WHERE m2.conversation_id = v.conversation_id) AS matches
FROM V v
LEFT JOIN (SELECT * FROM M QUALIFY ROW_NUMBER() OVER (PARTITION BY conversation_id ORDER BY ts) = 1) m USING (conversation_id)
ORDER BY v.visit_date DESC`;


// C. Customers to call: repeat buyers overdue for their next purchase.
// _mob is turned into an opaque id by server.js and never reaches the page.
Q.pd_follow = `WITH ${lines()},
B AS (SELECT mob, bill, d, ANY_VALUE(store) AS store, SUM(IF(amt > 0, amt, 0)) AS amt,
    ARRAY_AGG(cat ORDER BY amt DESC LIMIT 1)[OFFSET(0)] AS cat,
    LOGICAL_OR(REGEXP_CONTAINS(LOWER(cat), r'ear|stud|hoop|bali|jhumk')) AS has_ear,
    LOGICAL_OR(NOT REGEXP_CONTAINS(LOWER(cat), r'ear|stud|hoop|bali|jhumk') AND REGEXP_CONTAINS(LOWER(cat), r'ring|band|solitaire')) AS has_ring
  FROM L WHERE mob != '' GROUP BY mob, bill, d HAVING amt > 0),
C AS (SELECT mob, ARRAY_AGG(STRUCT(d, store, cat) ORDER BY d DESC, amt DESC LIMIT 1)[OFFSET(0)] AS last,
    COUNT(DISTINCT d) AS occ, MIN(d) AS first_d, MAX(d) AS last_d, SUM(amt) AS spent,
    LOGICAL_OR(has_ear) AS has_ear, LOGICAL_OR(has_ring) AS has_ring,
    STRING_AGG(DISTINCT cat, ', ') AS cats
  FROM B GROUP BY mob),
N AS (SELECT mob, ARRAY_AGG(party_name ORDER BY d DESC LIMIT 1)[OFFSET(0)] AS name FROM L WHERE mob != '' GROUP BY mob),
F AS (SELECT C.*, N.name, DATE_DIFF(@date_to, last_d, DAY) AS days_since,
    IF(occ >= 2, DATE_DIFF(last_d, first_d, DAY) / (occ - 1), NULL) AS avg_gap FROM C JOIN N USING (mob))
SELECT mob AS _mob, name, CONCAT('xxxxxx', RIGHT(mob, 4)) AS mob_masked, last.store AS last_store, CAST(last_d AS STRING) AS last_d,
  last.cat AS last_cat, days_since, occ, ROUND(avg_gap) AS avg_gap, spent, cats,
  (occ >= 2 AND days_since > GREATEST(avg_gap * 1.5, 30) AND days_since <= 365) AS due
FROM F
WHERE (occ >= 2 AND days_since > GREATEST(avg_gap * 1.5, 30) AND days_since <= 365)
  AND last.store IN ('Paschim Vihar, New Delhi', 'Malleshwaram, Bengaluru', 'Noida', 'Lajpat Nagar, New Delhi', 'Borivali', 'Chembur')
ORDER BY spent DESC
LIMIT 600`;

// B. Customer search and story (server.js). @salt keeps the customer id opaque.
const SEARCH = `WITH ${lines(false)},
C AS (SELECT mob, ARRAY_AGG(party_name ORDER BY d DESC LIMIT 1)[OFFSET(0)] AS name, COUNT(DISTINCT IF(amt > 0, bill, NULL)) AS bills,
  MAX(d) AS last_d, SUM(IF(amt > 0, amt, 0)) AS spent, STRING_AGG(DISTINCT store, ' · ') AS stores
  FROM L WHERE mob != '' GROUP BY mob)
SELECT TO_HEX(SHA256(CONCAT(@salt, mob))) AS id, name, CONCAT('xxxxxx', RIGHT(mob, 4)) AS mob_masked, bills,
  CAST(last_d AS STRING) AS last_d, spent, stores
FROM C
WHERE (@mob != '' AND mob = @mob) OR (@name != '' AND STRPOS(LOWER(name), @name) > 0)
ORDER BY last_d DESC LIMIT 25`;

const STORY_LINES = `WITH ${lines(false)}
SELECT CAST(d AS STRING) AS d, CAST(ts AS STRING) AS ts, bill, store, cat, sub, item, kind, amt, disc, band, customer_type, image_url,
  party_name, CONCAT('xxxxxx', RIGHT(mob, 4)) AS mob_masked
FROM L WHERE mob != '' AND TO_HEX(SHA256(CONCAT(@salt, mob))) = @id
ORDER BY ts DESC, amt DESC`;

// Jinn visits that belong to this customer: by name (same rules as D) or a converted visit at the
// same store whose bill was made within 4 hours of the visit start.
const STORY_VISITS = `WITH ${lines(false)},
ME AS (SELECT * FROM L WHERE mob != '' AND TO_HEX(SHA256(CONCAT(@salt, mob))) = @id),
NM AS (SELECT ARRAY_CONCAT_AGG(${toks('party_name')}) AS tk, ARRAY_AGG(DISTINCT ${FAMILY} IGNORE NULLS) AS fams FROM ME),
BL AS (SELECT bill, d, MIN(ts) AS ts, ANY_VALUE(${FAMILY}) AS fam FROM ME GROUP BY bill, d),
J AS (SELECT *, ${toks('customer_name')} AS tk FROM ${JINN})
SELECT j.conversation_id, CAST(j.visit_date AS STRING) AS visit_date, CAST(j.start_time_ist AS STRING) AS start_time_ist, j.store, j.associate,
  j.customer_name, j.primary_ask, j.is_converted, j.customer_reason, j.drop_off_detail, j.stock_gap_type, j.stock_gap_detail, j.jinn_score,
  CASE WHEN EXISTS (SELECT 1 FROM BL b WHERE j.is_converted AND b.d = j.visit_date AND b.fam = j.store
      AND b.ts BETWEEN DATETIME_SUB(j.start_time_ist, INTERVAL 15 MINUTE) AND DATETIME_ADD(j.start_time_ist, INTERVAL 4 HOUR))
    THEN IF(ARRAY_LENGTH(j.tk) >= 1 AND (SELECT COUNT(*) FROM UNNEST(j.tk) t WHERE t IN UNNEST(NM.tk)) = ARRAY_LENGTH(j.tk), 'Name + bill time', 'Bill time only')
    ELSE IF(ARRAY_LENGTH(j.tk) >= 2, 'Full name', 'First name, same store') END AS how
FROM J j, NM
WHERE (ARRAY_LENGTH(j.tk) >= 1 AND (SELECT COUNT(*) FROM UNNEST(j.tk) t WHERE t IN UNNEST(NM.tk)) = ARRAY_LENGTH(j.tk)
       AND (ARRAY_LENGTH(j.tk) >= 2 OR j.store IN UNNEST(NM.fams)))
   OR EXISTS (SELECT 1 FROM BL b WHERE j.is_converted AND b.d = j.visit_date AND b.fam = j.store
      AND b.ts BETWEEN DATETIME_SUB(j.start_time_ist, INTERVAL 15 MINUTE) AND DATETIME_ADD(j.start_time_ist, INTERVAL 4 HOUR))
ORDER BY j.start_time_ist DESC`;

module.exports = { Q, SEARCH, STORY_LINES, STORY_VISITS };
