"""Lucira Store360 - data build.

Pulls the month's raw aggregates from BigQuery, merges targets.csv and inputs.json,
and writes:
    store360_data.js            (loaded by index.html)
    snapshots/<YYYY-MM>.json    (month snapshot; frozen once the month is closed)

Usage:
    python build_store360_data.py                  # current month, data through yesterday (IST)
    python build_store360_data.py --month 2026-11

All scoring lives in store360_engine.js. This script only supplies facts.
"""
import re
import argparse, calendar, csv, datetime as dt, hashlib, hmac, json, os, re, sys, time

from google.cloud import bigquery

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT = "lucirajewelry-prod"
ACTIVITY_TABLE = f"{PROJECT}.ds_imputed_reporting.store_activity_log"   # store activity events; only completed ones are counted
INPUTS_TABLE = f"{PROJECT}.ds_imputed_reporting.store360_inputs"   # Excel uploads: kind target | manual
PP_INVENTORY_API = "https://pos-price-api-3mvv5mdr2q-el.a.run.app/inventory-full"   # the PP dashboard Inventory Margin tab
NON_SELLABLE_LOCATIONS = {"Repair", "Reserved Against Order", "Vendor Return", "Melting Stock", "Lost InTransit"}
IST = dt.timezone(dt.timedelta(hours=5, minutes=30))

# Stable Store IDs = primary ERP company_code. CS1 (old CoCo Chembur) rolls into FCS,
# Kondapur, Somajiguda and HSR are separate store lines (owner 2026-12-04).
STORES = [
    {"id": "FCS", "name": "Chembur", "codes": ["FCS", "CS1"], "company_ids": [7, 2], "frejun": ["lcsbomchb"]},
    {"id": "PN1", "name": "Pune", "codes": ["PN1"], "company_ids": [4], "frejun": ["lcspnqjmr"]},
    {"id": "N18", "name": "Noida", "codes": ["N18"], "company_ids": [6], "frejun": ["lcnois18"]},
    {"id": "BO1", "name": "Borivali", "codes": ["BO1"], "company_ids": [5], "frejun": ["lcmbombor"]},
    {"id": "PV1", "name": "Paschim Vihar", "codes": ["PV1"], "company_ids": [8], "frejun": ["lcsdelpvh"]},
    {"id": "LPN", "name": "Lajpat", "codes": ["LPN"], "company_ids": [9], "frejun": ["lcsdelljn"]},
    {"id": "MAL", "name": "Malleshwaram", "codes": ["MAL"], "company_ids": [10], "frejun": ["lcsblrmal"]},
    {"id": "KON", "name": "Kondapur", "codes": ["KON", "FKO"], "company_ids": [11, 13], "frejun": ["ljhydkdp"]},   # FKO till 27 Nov, KON (Lakshyalakshmi LLP) from 28 Nov
    {"id": "FHY", "name": "Somajiguda", "codes": ["FHY"], "company_ids": [12], "frejun": []},                       # Aurevia Retail LLP, Hyderabad
    {"id": "HSR", "name": "HSR", "codes": ["HSR"], "company_ids": [-1], "frejun": []},                             # no ERP code yet; targets from the sheet
]


def case_expr(col, key, cast=None):
    parts = []
    for s in STORES:
        vals = ", ".join(repr(v) for v in s[key]) or "NULL"
        parts.append(f"WHEN {col} IN ({vals}) THEN '{s['id']}'")
    return "CASE " + " ".join(parts) + " END"


STORE_BY_CODE = case_expr("company_code", "codes")
STORE_BY_CID = case_expr("company_id", "company_ids")
STORE_BY_FREJUN = case_expr("SPLIT(LOWER(creator), '@')[OFFSET(0)]", "frejun")

SALES = f"`{PROJECT}.ornaverse_erp_administration.Sales_overview_table`"
PHONE = "RIGHT(REGEXP_REPLACE(COALESCE({c}, ''), r'[^0-9]', ''), 10)"


MTO_BACKLOG_FROM = "2026-07-01"


def queries(S, T, H0, gst, evre):
    """S = month start, T = data-through date, H0 = first day of the inventory history window."""
    q = {}
    # 1. Net billed revenue (owner rule: billed = Rts + Billed Returns, ex-GST = gross/1.03)
    q["sales_daily"] = f"""
      SELECT {STORE_BY_CODE} store, CAST(Transaction_Date AS STRING) d,
        SUM(gross_amount)/{gst} net,
        SUM(IF(Fullfillment='Rts', gross_amount, 0))/{gst} rts_net,
        SUM(IF(Fullfillment='Billed Returns', gross_amount, 0))/{gst} ret_net,
        COUNT(DISTINCT IF(Fullfillment='Rts' AND doc_gross > 0, document_no, NULL)) invoices,   -- orders: zero-value invoices (free coins / freebies) are not orders
        COUNT(DISTINCT IF(Fullfillment='Billed Returns', document_no, NULL)) return_docs,
        SUM(IF(Fullfillment='Rts' AND IFNULL(MTO_doc_no, '') != '', gross_amount, 0))/{gst} mto_billed,
        COUNT(DISTINCT IF(Fullfillment='Rts' AND IFNULL(MTO_doc_no, '') != '', document_no, NULL)) mto_billed_docs
      FROM (SELECT *, SUM(gross_amount) OVER (PARTITION BY company_code, Fullfillment, document_no) doc_gross
            FROM {SALES}
            WHERE Channel='Store' AND Fullfillment IN ('Rts','Billed Returns')
              AND Transaction_Date BETWEEN '{S}' AND '{T}')
      GROUP BY 1,2 HAVING store IS NOT NULL"""
    # MTO booked in the period (NOT revenue). "Open" = not yet billed as an Rts and not in mto_order_exclude.
    q["mto_daily"] = f"""
      WITH ref AS (
        SELECT DISTINCT MTO_doc_no r FROM {SALES} WHERE Fullfillment='Rts' AND MTO_doc_no IS NOT NULL AND MTO_doc_no != ''
        UNION DISTINCT SELECT document_no FROM `{PROJECT}.ornaverse_erp_administration.mto_order_exclude`)
      SELECT {STORE_BY_CODE} store, CAST(Transaction_Date AS STRING) d,
        SUM(gross_amount)/{gst} mto_net, SUM(IF(ref.r IS NULL, gross_amount, 0))/{gst} mto_open_net,
        COUNT(DISTINCT s.document_no) mto_docs, COUNT(DISTINCT IF(ref.r IS NULL, s.document_no, NULL)) mto_open_docs
      FROM {SALES} s LEFT JOIN ref ON ref.r = s.document_no
      WHERE Channel='Store' AND Fullfillment='MTO' AND Transaction_Date BETWEEN '{S}' AND '{T}'
      GROUP BY 1,2 HAVING store IS NOT NULL"""
    # MTO backlog (owner 2026-12-08): MTO_Orders (MTO Order Journey table) holds the full MTO history, Sales_overview_table only has MTO rows from 20 Oct.
    # Pending = booked from MTO_BACKLOG_FROM, no RTS_NO, not already billed as an Rts (Sales_overview MTO_doc_no link) and not in mto_order_exclude.
    q["mto_backlog"] = f"""
      WITH ref AS (
        SELECT DISTINCT MTO_doc_no r FROM {SALES} WHERE Fullfillment='Rts' AND MTO_doc_no IS NOT NULL AND MTO_doc_no != ''
        UNION DISTINCT SELECT document_no FROM `{PROJECT}.ornaverse_erp_administration.mto_order_exclude`)
      SELECT {STORE_BY_CODE} store, FORMAT_DATE('%Y-%m', order_date) m,
        COUNT(DISTINCT s.document_no) docs, SUM(gross_amount)/{gst} net, CAST(MIN(order_date) AS STRING) oldest
      FROM `{PROJECT}.ds_imputed_reporting.MTO_Orders` s LEFT JOIN ref ON ref.r = s.document_no
      WHERE Channel='Store' AND order_date >= '{MTO_BACKLOG_FROM}' AND IFNULL(RTS_NO, '') = '' AND ref.r IS NULL
      GROUP BY 1,2 HAVING store IS NOT NULL"""
    # Same backlog, one row per MTO document (owner 2026-12-08: wants document-wise detail per store).
    q["mto_backlog_docs"] = f"""
      WITH ref AS (
        SELECT DISTINCT MTO_doc_no r FROM {SALES} WHERE Fullfillment='Rts' AND MTO_doc_no IS NOT NULL AND MTO_doc_no != ''
        UNION DISTINCT SELECT document_no FROM `{PROJECT}.ornaverse_erp_administration.mto_order_exclude`)
      SELECT {STORE_BY_CODE} store, s.document_no doc, CAST(MIN(order_date) AS STRING) d,
        ANY_VALUE(party_name) customer, ANY_VALUE(COALESCE(NULLIF(mobile1, ''), mobile)) mobile,
        STRING_AGG(DISTINCT item_name, ', ' LIMIT 5) items, STRING_AGG(DISTINCT full_sku, ', ' LIMIT 5) skus,
        SUM(pieces) pcs, SUM(gross_amount)/{gst} net,
        DATE_DIFF(CURRENT_DATE('Asia/Kolkata'), MIN(order_date), DAY) age_days
      FROM `{PROJECT}.ds_imputed_reporting.MTO_Orders` s LEFT JOIN ref ON ref.r = s.document_no
      WHERE Channel='Store' AND order_date >= '{MTO_BACKLOG_FROM}' AND IFNULL(RTS_NO, '') = '' AND ref.r IS NULL
      GROUP BY 1,2 HAVING store IS NOT NULL ORDER BY store, d"""
    # 2. Verified footfall: distinct shopping party (phone) per store per day.
    #    check-in rows of the walk-in log (state IS NULL) UNION buyers (Rts / MTO booking).
    #    Returns, scheme receipts and repairs never create a visit => service-only is excluded.
    q["footfall_daily"] = f"""
      WITH raw AS (
        SELECT {STORE_BY_CODE} store, DATE(date) d,
               COALESCE(NULLIF({PHONE.format(c='mobile')}, ''), CONCAT('C', CAST(customer_id AS STRING))) ph,
               REGEXP_CONTAINS(LOWER(IFNULL(notes, '')), r'{evre}') is_event
        FROM `{PROJECT}.Lucira_Prod.customer_walkin`
        WHERE source IN ('Store Walkin','Manual','Enquiry') AND DATE(date) BETWEEN '{S}' AND '{T}'),
      chk AS (SELECT store, d, ph, 0 bought FROM raw WHERE NOT is_event),
      buy AS (
        SELECT {STORE_BY_CODE} store, Transaction_Date d,
               COALESCE(NULLIF({PHONE.format(c='COALESCE(Cus_mobile, mobile1)')}, ''), CONCAT('P', CAST(party_id AS STRING))) ph, 1 bought
        FROM {SALES}
        WHERE Channel='Store' AND Fullfillment IN ('Rts','MTO') AND Transaction_Date BETWEEN '{S}' AND '{T}'),
      v AS (
        SELECT store, d, ph, MAX(bought) bought, MAX(1-bought) checked_in
        FROM (SELECT * FROM chk UNION ALL SELECT * FROM buy)
        WHERE store IS NOT NULL AND ph IS NOT NULL AND ph != '' GROUP BY 1,2,3)
      SELECT store, CAST(d AS STRING) d, COUNT(*) visits, SUM(checked_in) checkins, SUM(bought) buying_visits,
             COUNTIF(bought=1 AND checked_in=0) buyers_no_checkin
      FROM v GROUP BY 1,2"""
    # Event / activity walk-ins that were taken OUT of footfall (notes match the event pattern)
    q["events_daily"] = f"""
      SELECT {STORE_BY_CODE} store, CAST(DATE(date) AS STRING) d, COUNT(DISTINCT CONCAT(IFNULL(mobile,''), CAST(customer_id AS STRING))) events_removed
      FROM `{PROJECT}.Lucira_Prod.customer_walkin`
      WHERE source IN ('Store Walkin','Manual','Enquiry') AND DATE(date) BETWEEN '{S}' AND '{T}'
        AND REGEXP_CONTAINS(LOWER(IFNULL(notes, '')), r'{evre}')
      GROUP BY 1,2 HAVING store IS NOT NULL"""
    # 7. Repeat buyers: unique buyers this month with a completed (billed) Lucira purchase before the month
    q["repeat"] = f"""
      WITH b AS (
        SELECT {STORE_BY_CODE} store, Channel, Transaction_Date d,
               COALESCE(NULLIF({PHONE.format(c='COALESCE(Cus_mobile, mobile1)')}, ''), CONCAT('P', CAST(party_id AS STRING))) k
        FROM {SALES} WHERE Fullfillment='Rts'),
      prior AS (SELECT DISTINCT k FROM b WHERE d < '{S}'),
      cur AS (SELECT DISTINCT store, k FROM b WHERE Channel='Store' AND d BETWEEN '{S}' AND '{T}' AND store IS NOT NULL)
      SELECT cur.store, COUNT(*) buyers, COUNTIF(prior.k IS NOT NULL) repeat_buyers
      FROM cur LEFT JOIN prior USING (k) GROUP BY 1"""
    # 8. Scheme enrolments: new confirmed (scheme_status=1), not cancelled
    q["schemes_daily"] = f"""
      SELECT {STORE_BY_CID} store, CAST(DATE(creation_date,'Asia/Kolkata') AS STRING) d,
             COUNT(DISTINCT scheme_enrollment_id) schemes
      FROM `{PROJECT}.Pos.scheme_enrollment`
      WHERE scheme_status=1 AND IFNULL(is_cancelled, FALSE)=FALSE
        AND DATE(creation_date,'Asia/Kolkata') BETWEEN '{S}' AND '{T}'
      GROUP BY 1,2 HAVING store IS NOT NULL"""
    # 9. Calling: outbound calls dialled from the store's FreJun login. Connected = answered and talk > 30 s
    #    (duration_seconds is really minutes).
    q["calls_daily"] = f"""
      SELECT {STORE_BY_FREJUN} store, CAST(DATE(call_start,'Asia/Kolkata') AS STRING) d,
             COUNTIF(call_type='outgoing' AND call_status!='not-initiated') calls,
             COUNTIF(call_type='outgoing' AND call_status='answered' AND duration_seconds*60>30) connected,
             SUM(IF(call_status='answered', duration_seconds*60, 0)) talk_sec
      FROM `{PROJECT}.frejun_data.frejun_call_log`
      WHERE DATE(call_start,'Asia/Kolkata') BETWEEN '{S}' AND '{T}'
      GROUP BY 1,2 HAVING store IS NOT NULL"""
    # Store calling by person: a shared store login (no dot before the @) carries the dialling person in the call tag
    # ("Borivali - Sarika Adangale"); a call with no such tag stays under the store login (person = NULL).
    q["calls_person"] = f"""
      SELECT {STORE_BY_FREJUN} store,
             IF(NOT CONTAINS_SUBSTR(SPLIT(LOWER(creator), '@')[OFFSET(0)], '.'),
                (SELECT TRIM(REGEXP_EXTRACT(JSON_VALUE(tg, '$.name'), r'^[A-Za-z ]+-[ ]*(.+)$'))
                 FROM UNNEST(JSON_QUERY_ARRAY(tags)) tg WHERE REGEXP_CONTAINS(JSON_VALUE(tg, '$.name'), r'^[A-Za-z ]+-[ ]*[^ ]') LIMIT 1), NULL) person,
             IF(NOT CONTAINS_SUBSTR(SPLIT(LOWER(creator), '@')[OFFSET(0)], '.'),
                (SELECT TRIM(REGEXP_EXTRACT(JSON_VALUE(tg, '$.name'), r'^([A-Za-z ]+)-'))
                 FROM UNNEST(JSON_QUERY_ARRAY(tags)) tg WHERE REGEXP_CONTAINS(JSON_VALUE(tg, '$.name'), r'^[A-Za-z ]+-[ ]*[^ ]') LIMIT 1), NULL) tag_store,
             CAST(DATE(call_start,'Asia/Kolkata') AS STRING) d,
             COUNTIF(call_type='outgoing' AND call_status!='not-initiated') calls,
             COUNTIF(call_type='outgoing' AND call_status='answered') answered,
             COUNTIF(call_type='outgoing' AND call_status='answered' AND duration_seconds*60>30) connected,
             SUM(IF(call_status='answered', duration_seconds*60, 0)) talk_sec,
             COUNTIF(call_type='incoming') inc,
             COUNTIF(call_type='incoming' AND call_status!='answered') inc_missed
      FROM `{PROJECT}.frejun_data.frejun_call_log`
      WHERE DATE(call_start,'Asia/Kolkata') BETWEEN '{S}' AND '{T}'
      GROUP BY 1,2,3,4 HAVING store IS NOT NULL"""
    # Appointments (Zoho store-visit meetings) by scheduled visit date
    q["appts_daily"] = f"""
      SELECT {STORE_BY_CODE.replace('company_code', 'venue_store')} store, CAST(visit_date AS STRING) d, COUNT(DISTINCT meeting_id) appts
      FROM `{PROJECT}.ds_imputed_reporting.zoho_store_visit_meetings_v`
      WHERE visit_date BETWEEN '{S}' AND '{T}' GROUP BY 1,2 HAVING store IS NOT NULL"""
    # Inventory ceiling base: net billed sales (ex-GST) for the history window + first-ever sale date
    q["history"] = f"""
      SELECT {STORE_BY_CODE} store, FORMAT_DATE('%Y-%m', Transaction_Date) m, SUM(gross_amount)/{gst} net
      FROM {SALES}
      WHERE Channel='Store' AND Fullfillment IN ('Rts','Billed Returns')
        AND Transaction_Date >= '{H0}' AND Transaction_Date < '{S}'
      GROUP BY 1,2 HAVING store IS NOT NULL"""
    q["first_sale"] = f"""
      SELECT {STORE_BY_CODE} store, CAST(MIN(Transaction_Date) AS STRING) first_sale
      FROM {SALES} WHERE Channel='Store' AND Fullfillment='Rts' GROUP BY 1 HAVING store IS NOT NULL"""
    # JC360: primary seller from the POS invoice
    q["jc"] = f"""
      WITH s AS (
        SELECT {STORE_BY_CODE} store, document_no, SUM(gross_amount)/{gst} net,
               ANY_VALUE(COALESCE(NULLIF({PHONE.format(c='COALESCE(Cus_mobile, mobile1)')}, ''), CONCAT('P', CAST(party_id AS STRING)))) k
        FROM {SALES} WHERE Channel='Store' AND Fullfillment='Rts' AND Transaction_Date BETWEEN '{S}' AND '{T}'
        GROUP BY 1,2),
      i AS (SELECT document_no, ANY_VALUE(sales_person_id) sp FROM `{PROJECT}.ornaverse_erp_administration.invoice` GROUP BY 1),
      e AS (SELECT employee_id, ANY_VALUE(employee_name) nm FROM `{PROJECT}.ornaverse_erp_administration_1.employee` GROUP BY 1),
      prior AS (SELECT DISTINCT COALESCE(NULLIF({PHONE.format(c='COALESCE(Cus_mobile, mobile1)')}, ''), CONCAT('P', CAST(party_id AS STRING))) k
                FROM {SALES} WHERE Fullfillment='Rts' AND Transaction_Date < '{S}')
      SELECT s.store, i.sp jc_id, e.nm jc_name, COUNTIF(s.net > 0) invoices, SUM(s.net) net, COUNT(DISTINCT s.k) buyers,
             COUNT(DISTINCT IF(prior.k IS NOT NULL, s.k, NULL)) repeat_buyers
      FROM s LEFT JOIN i USING (document_no) LEFT JOIN e ON e.employee_id = i.sp LEFT JOIN prior ON prior.k = s.k
      WHERE s.store IS NOT NULL GROUP BY 1,2,3"""
    q["jc_schemes"] = f"""
      SELECT {STORE_BY_CID} store, sales_person_id jc_id, COUNT(DISTINCT scheme_enrollment_id) schemes
      FROM `{PROJECT}.Pos.scheme_enrollment`
      WHERE scheme_status=1 AND IFNULL(is_cancelled, FALSE)=FALSE AND DATE(creation_date,'Asia/Kolkata') BETWEEN '{S}' AND '{T}'
      GROUP BY 1,2 HAVING store IS NOT NULL"""
    q["gbp"] = f"""
      SELECT store_code, CAST(report_date AS STRING) d, review_count, ROUND(average_rating, 1) average_rating
      FROM `{PROJECT}.ds_imputed_reporting.google_business_profile_daily`
      WHERE review_count IS NOT NULL AND average_rating IS NOT NULL
      QUALIFY ROW_NUMBER() OVER (PARTITION BY store_code ORDER BY report_date DESC) = 1"""
    # Buyer review collection: Google reviews per day (store_code is mapped to the store) and the distinct store buyers (Rts) per day.
    q["gbp_reviews"] = f"""
      SELECT store, CAST(d AS STRING) d, SUM(n) n FROM (
        -- google_business_profile_daily holds the running review total per day; new reviews = rise since the previous snapshot,
        -- booked to the day before the snapshot (same dating as the old google_rating_daily_dfs feed). Drops (deleted reviews) count as 0.
        SELECT {case_expr("store_code", "codes")} store, DATE_SUB(report_date, INTERVAL 1 DAY) d,
               GREATEST(review_count - LAG(review_count) OVER (PARTITION BY store_code ORDER BY report_date), 0) n
        FROM `{PROJECT}.ds_imputed_reporting.google_business_profile_daily`
        WHERE review_count IS NOT NULL AND report_date BETWEEN DATE_SUB(DATE '{S}', INTERVAL 7 DAY) AND DATE_ADD(DATE '{T}', INTERVAL 1 DAY))
      WHERE n IS NOT NULL AND d BETWEEN '{S}' AND '{T}' AND store IS NOT NULL
      GROUP BY 1,2"""
    q["gbp_reviews_asof"] = f"""
      SELECT CAST(DATE_SUB(MAX(report_date), INTERVAL 1 DAY) AS STRING) d FROM `{PROJECT}.ds_imputed_reporting.google_business_profile_daily` WHERE review_count IS NOT NULL"""
    q["buyers_daily"] = f"""
      WITH b AS (
        SELECT {STORE_BY_CODE} store, Transaction_Date d,
          COALESCE(NULLIF({PHONE.format(c='COALESCE(Cus_mobile, mobile1)')}, ''), CONCAT('P', CAST(party_id AS STRING))) ph,
          gross_amount/{gst} net
        FROM {SALES} WHERE Channel='Store' AND Fullfillment='Rts'),
      f AS (SELECT ph, MIN(d) first FROM b GROUP BY ph)
      SELECT b.store, CAST(b.d AS STRING) d, b.ph, SUM(b.net) net, CAST(ANY_VALUE(f.first) AS STRING) first
      FROM b JOIN f USING (ph)
      WHERE b.d BETWEEN '{S}' AND '{T}' AND b.store IS NOT NULL GROUP BY 1,2,3"""
    # More KPIs (feedback 2026-11-27): category sales / pieces / diamond carats, scheme value, last-year sales, stock ageing
    q["sales_cat"] = f"""
      SELECT {STORE_BY_CODE} store, CAST(Transaction_Date AS STRING) d, COALESCE(NULLIF(type_name, ''), 'Other') cat,
             SUM(gross_amount)/{gst} net,
             SUM(IF(Fullfillment='Rts', IFNULL(pieces, 0), 0)) pcs_rts,
             SUM(IF(Fullfillment='Rts', IFNULL(diamond_weight, 0), -IFNULL(diamond_weight, 0))) dia
      FROM {SALES}
      WHERE Channel='Store' AND Fullfillment IN ('Rts','Billed Returns') AND Transaction_Date BETWEEN '{S}' AND '{T}'
      GROUP BY 1,2,3 HAVING store IS NOT NULL"""
    q["scheme_val"] = f"""
      SELECT {STORE_BY_CID} store, CAST(DATE(creation_date,'Asia/Kolkata') AS STRING) d,
             COUNT(DISTINCT scheme_enrollment_id) n, SUM(total_amount) amt
      FROM `{PROJECT}.Pos.scheme_enrollment`
      WHERE scheme_status=1 AND IFNULL(is_cancelled, FALSE)=FALSE AND DATE(creation_date,'Asia/Kolkata') BETWEEN '{S}' AND '{T}'
      GROUP BY 1,2 HAVING store IS NOT NULL"""
    q["ly_daily"] = f"""
      SELECT {STORE_BY_CODE} store, CAST(DATE_ADD(Transaction_Date, INTERVAL 1 YEAR) AS STRING) d, SUM(gross_amount)/{gst} net
      FROM {SALES}
      WHERE Channel='Store' AND Fullfillment IN ('Rts','Billed Returns')
        AND Transaction_Date BETWEEN DATE_SUB(DATE '{S}', INTERVAL 1 YEAR) AND DATE_SUB(DATE '{T}', INTERVAL 1 YEAR)
      GROUP BY 1,2 HAVING store IS NOT NULL"""
    _locs = ", ".join(repr(x) for x in sorted(NON_SELLABLE_LOCATIONS))
    q["ageing"] = f"""
      SELECT company_code,
             CASE WHEN a <= 90 THEN 'b1' WHEN a <= 180 THEN 'b2' WHEN a <= 365 THEN 'b3' ELSE 'b4' END b,
             SUM(IFNULL(pieces, 0)) pcs, SUM(IFNULL(item_cost, 0)) cost
      FROM (SELECT company_code, pieces, item_cost, DATE_DIFF(CURRENT_DATE('Asia/Kolkata'), document_date, DAY) a
            FROM `{PROJECT}.ds_imputed_reporting.Live_inventory`
            WHERE IFNULL(location_name, '') NOT IN ({_locs}) AND IFNULL(is_allocated, 0) != 1 AND document_date IS NOT NULL)
      GROUP BY 1,2"""
    q["freshness"] = f"""
      SELECT 'pos_sales' src, CAST(MAX(Transaction_Date) AS STRING) latest FROM {SALES} WHERE Channel='Store'
      UNION ALL SELECT 'walkin_log', CAST(MAX(DATE(date)) AS STRING) FROM `{PROJECT}.Lucira_Prod.customer_walkin` WHERE source IN ('Store Walkin','Manual','Enquiry')
      UNION ALL SELECT 'schemes', CAST(MAX(DATE(creation_date,'Asia/Kolkata')) AS STRING) FROM `{PROJECT}.Pos.scheme_enrollment`
      UNION ALL SELECT 'calls', CAST(MAX(DATE(call_start,'Asia/Kolkata')) AS STRING) FROM `{PROJECT}.frejun_data.frejun_call_log`
      UNION ALL SELECT 'inventory', CAST(MAX(document_date) AS STRING) FROM `{PROJECT}.ds_imputed_reporting.Live_inventory`
      UNION ALL SELECT 'inventory_pricing', CAST(MAX(DATE(snapshot_created_at,'Asia/Kolkata')) AS STRING) FROM `{PROJECT}.pricing_snapshots.inventory_margin`
      UNION ALL SELECT 'appointments', CAST(MAX(created_date) AS STRING) FROM `{PROJECT}.ds_imputed_reporting.zoho_store_visit_meetings_v`"""
    return q


def num(v):
    if v is None:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return v
    return int(f) if f == int(f) and abs(f) < 1e15 and not isinstance(v, float) else round(f, 2)


def add_months(d, n):
    y, m = divmod(d.year * 12 + d.month - 1 + n, 12)
    return dt.date(y, m + 1, 1)



CODE2STORE = {c: st["id"] for st in STORES for c in st["codes"]}


def _accumulate_inventory(rows):
    """rows: dicts with company_code, pieces, purchase_amount, calc_total_cp_cost, selling_amount, location_name, is_allocated.
    Stock value = the PP Inventory Margin tab's Purchase Amount (item cost incl. 3% GST); a line with no cost uses
    that tab's own calculation (calc_total_cp_cost, today's rates) x pieces."""
    out = {}
    for r in rows:
        sid = CODE2STORE.get(r.get("company_code"))
        if not sid:
            continue
        o = out.setdefault(sid, {"store": sid, "items": 0, "pieces": 0, "stock_value": 0.0, "calc_items": 0, "calc_value": 0.0,
                                 "nocost_items": 0, "sell_value": 0.0, "excluded_items": 0, "excluded_value": 0.0})
        pcs = int(r.get("pieces") or 0) or 1
        pa, cp, sell = r.get("purchase_amount"), r.get("calc_total_cp_cost"), r.get("selling_amount")
        calc = False
        if pa is not None and pa > 0:
            val = float(pa)
        elif (r.get("calc_metal_amount") or 0) > 0:
            # no item cost booked: PP's own cost build on today's rates = (diamond CP + stone CP + labour + metal) x 1.03 GST
            unit = (float(r.get("calc_total_diamond_cp") or 0) + float(r.get("calc_gemstone_cp") or 0)
                    + float(r.get("calc_labour_charge") or 0) + float(r.get("calc_metal_amount") or 0)) * 1.03
            val, calc = unit * pcs, True
        elif cp:
            val, calc = float(cp) * pcs, True
        else:
            val = 0.0
            o["nocost_items"] += 1
        if (r.get("location_name") in NON_SELLABLE_LOCATIONS) or int(r.get("is_allocated") or 0) == 1:
            o["excluded_items"] += 1
            o["excluded_value"] += val
            continue
        o["items"] += 1; o["pieces"] += pcs; o["stock_value"] += val; o["sell_value"] += float(sell or 0)
        if calc:
            o["calc_items"] += 1; o["calc_value"] += val
    for o in out.values():
        for k in ("stock_value", "calc_value", "sell_value", "excluded_value"):
            o[k] = round(o[k], 2)
    return out


def load_pp_inventory(client):
    """Same rows the PP dashboard Inventory Margin tab shows. The published snapshot is read straight from storage
    (fast); the PP API (which rebuilds the snapshot, 1-3 minutes) is only called when the snapshot is over 26 hours old.
    The BigQuery copy is a last fallback."""
    import gzip, urllib.request
    BLOB = "https://storage.googleapis.com/lucirajewelry-prod-pricing-snapshots/pricing-snapshots/inventory_full.json.gz"

    def fetch():
        r = urllib.request.urlopen(BLOB, timeout=90)
        raw = r.read()
        info = json.loads(r.headers.get("x-goog-meta-snapshot") or "{}")
        try:
            raw = gzip.decompress(raw)
        except OSError:
            pass
        return raw, info

    def age_hours(info):
        try:
            return (dt.datetime.now(dt.timezone.utc) - dt.datetime.fromisoformat(info["snapshot_created_at"])).total_seconds() / 3600
        except Exception:
            return 1e9
    try:
        raw, info = fetch()
        if age_hours(info) > 26:
            urllib.request.urlopen(PP_INVENTORY_API + "?refresh=1", timeout=240).read()
            raw, info = fetch()
        meta = {"snapshot": info}
        p = json.loads(raw)
        cols = p["columns"]
        need = ["company_code", "pieces", "purchase_amount", "calc_total_cp_cost", "selling_amount", "location_name", "is_allocated",
                "calc_total_diamond_cp", "calc_gemstone_cp", "calc_labour_charge", "calc_metal_amount"]
        ix = {c: cols.index(c) for c in need}
        inv = _accumulate_inventory({c: row[i] for c, i in ix.items()} for row in p["data"])
        return inv, {"source": "PP Inventory Margin tab snapshot", "snapshot_at": meta["snapshot"].get("snapshot_created_at"),
                     "prices_date": meta["snapshot"].get("prices")}
    except Exception as e:
        print("  PP inventory snapshot failed, using BigQuery copy:", str(e)[:120])
        rows = client.query(f"SELECT company_code, pieces, purchase_amount, calc_total_cp_cost, selling_amount, location_name, is_allocated, "
                            f"calc_total_diamond_cp, calc_gemstone_cp, calc_labour_charge, calc_metal_amount, snapshot_created_at FROM `{PROJECT}.pricing_snapshots.inventory_margin`").result()
        rows = [dict(r) for r in rows]
        snap = max((r["snapshot_created_at"] for r in rows if r.get("snapshot_created_at")), default=None)
        return _accumulate_inventory(rows), {"source": "pricing_snapshots.inventory_margin (BigQuery copy)", "snapshot_at": snap.isoformat() if snap else None, "prices_date": None}


def overlay_live_cost(client, inv):
    """Stock value (cost) and pieces from the GCP table ds_imputed_reporting.Live_inventory: SUM(item_cost) per store.
    Not-sellable locations and allocated lines are left out, as before. Selling value still comes from the PP snapshot."""
    locs = ", ".join(repr(x) for x in sorted(NON_SELLABLE_LOCATIONS))
    rows = client.query(f"""
        SELECT company_code, SUM(IFNULL(pieces, 0)) pcs, COUNT(*) items, SUM(IFNULL(item_cost, 0)) cost, MAX(document_date) mx
        FROM `{PROJECT}.ds_imputed_reporting.Live_inventory`
        WHERE IFNULL(location_name, '') NOT IN ({locs}) AND IFNULL(is_allocated, 0) != 1
        GROUP BY 1""").result()
    agg = {}
    for r in rows:
        sid = CODE2STORE.get(r["company_code"])
        if not sid:
            continue
        a = agg.setdefault(sid, {"pcs": 0, "items": 0, "cost": 0.0})
        a["pcs"] += int(r["pcs"] or 0); a["items"] += int(r["items"] or 0); a["cost"] += float(r["cost"] or 0)
    for sid, a in agg.items():
        o = inv.setdefault(sid, {"store": sid, "items": 0, "pieces": 0, "stock_value": 0.0, "calc_items": 0, "calc_value": 0.0,
                                 "nocost_items": 0, "sell_value": 0.0, "excluded_items": 0, "excluded_value": 0.0})
        o["stock_value"], o["pieces"], o["items"] = a["cost"], a["pcs"], a["items"]
        o["calc_items"], o["calc_value"] = 0, 0.0
    return inv


def load_uploaded(client, month):
    """Latest uploaded value per (kind, store, field) for the month, from the Excel imports."""
    try:
        rows = list(client.query(f"""
            SELECT kind, store_id, field, value, version, CAST(loaded_at AS STRING) loaded_at, loaded_by
            FROM `{INPUTS_TABLE}` WHERE month = '{month}'
            QUALIFY ROW_NUMBER() OVER (PARTITION BY kind, store_id, field ORDER BY version DESC, loaded_at DESC) = 1""").result())
    except Exception:
        return [], []
    return [dict(r) for r in rows if r["kind"] == "target"], [dict(r) for r in rows if r["kind"] == "manual"]


def manual_from_uploads(rows):
    man = {"amply": {}, "google_rating": {}, "reviews": {}, "activity_counts": {}, "amply_daily": {}}

    def f(v):
        try:
            return float(v)
        except (TypeError, ValueError):
            return None
    for r in rows:
        sid, fld, v = r["store_id"], r["field"], r["value"]
        if fld == "amply_rate":
            man["amply"].setdefault(sid, {})["rate"] = f(v)
        elif fld == "amply_basis":
            man["amply"].setdefault(sid, {})["basis"] = v
        elif fld == "amply_as_of":
            man["amply"].setdefault(sid, {})["as_of"] = v
        elif fld == "google_rating":
            man["google_rating"].setdefault(sid, {})["rating"] = f(v)
        elif fld == "google_review_count":
            man["google_rating"].setdefault(sid, {})["review_count"] = f(v)
        elif fld == "google_new_reviews":
            man["google_rating"].setdefault(sid, {})["new_reviews"] = f(v)
        elif fld == "reviews_published":
            man["reviews"].setdefault(sid, {})["published_reviews"] = f(v)
        elif fld == "reviews_eligible":
            man["reviews"].setdefault(sid, {})["eligible_buying_visits"] = f(v)
        elif fld == "reviews_requests":
            man["reviews"].setdefault(sid, {})["review_requests"] = f(v)
        elif fld == "activities_done":
            man["activity_counts"][sid] = f(v)
        elif fld.startswith("amply_day:"):
            rate, _, score = str(v).partition("|")
            man["amply_daily"].setdefault(sid, {})[fld[10:]] = {"rate": f(rate), "score": f(score)}
    return man


def _iso(d):
    d = str(d or "").strip().replace("/", "-")[:10]
    m = re.fullmatch(r"(\d{4})-(\d{1,2})-(\d{1,2})", d)
    if m:
        return "%s-%02d-%02d" % (m.group(1), int(m.group(2)), int(m.group(3)))
    m = re.fullmatch(r"(\d{1,2})-(\d{1,2})-(\d{4})", d)
    if m:
        return "%s-%02d-%02d" % (m.group(3), int(m.group(2)), int(m.group(1)))
    return None


def _num(v):
    try:
        return float(v) if str(v).strip() != "" else None
    except (TypeError, ValueError):
        return None


AMPLY_COLS = ["Completion Rate", "Avg Score", "Avg Audit Compliance", "Action Completion Rate", "Approval Rate"]


def load_activity(client, month):
    """Events of the month from the activity log table. None if the table cannot be read."""
    y, m = int(month[:4]), int(month[5:7])
    S, E = "%04d-%02d-01" % (y, m), "%04d-%02d-%02d" % (y, m, calendar.monthrange(y, m)[1])
    try:
        rows = list(client.query(f"""SELECT CAST(activity_date AS STRING) d, store_id, store, organized_from, status, activity_name, organizer,
            footfall, cost, completion_status, is_completed FROM `{ACTIVITY_TABLE}` WHERE activity_date BETWEEN '{S}' AND '{E}'
            ORDER BY activity_date, store, activity_name""").result())
    except Exception:
        return None
    return [dict(r) for r in rows]


def amply_raw_rows(month, up_manual):
    """Every row of the Amply day-wise export for the month: [iso date, asset, 5 numbers]. The bundled amply_daily.csv is the
    base, owner / marketing uploads (store_id AMPLY, field amply_raw:<date>:<asset>) replace or add rows."""
    rows = {}
    p = os.path.join(HERE, "amply_daily.csv")
    if os.path.exists(p):
        with open(p, encoding="utf-8-sig") as fh:
            for r in csv.DictReader(fh):
                d, a = _iso(r.get("Date")), (r.get("Asset Name") or "").strip()
                if d and a and d.startswith(month):
                    rows[(d, a)] = [_num(r.get(c)) for c in AMPLY_COLS]
    for u in up_manual:
        if u.get("store_id") == "AMPLY" and str(u.get("field", "")).startswith("amply_raw:"):
            _, d, a = u["field"].split(":", 2)
            if d.startswith(month):
                parts = (str(u["value"]).split("|") + [""] * 5)[:5]
                rows[(d, a)] = [_num(x) for x in parts]
    return [[d, a] + v for (d, a), v in sorted(rows.items(), key=lambda kv: kv[0][0])]


def amply_daily_from_raw(raw, names):
    out = {}
    for r in raw:
        sid = names.get(r[1])
        if sid and r[2] is not None:
            out.setdefault(sid, {})[r[0]] = {"rate": r[2], "score": r[3]}
    return out


REV_NAMES = {"paschimvihar": "PV1", "borivali": "BO1", "noida": "N18", "pune": "PN1", "malleshwaram": "MAL", "chembur": "FCS", "lajpatnagar": "LPN", "lajpat": "LPN"}


def _rev_iso(s):
    s = str(s).strip()
    for fmt in ("%d-%b-%y", "%d-%b-%Y", "%d-%m-%Y", "%Y-%m-%d"):
        try:
            return dt.datetime.strptime(s, fmt).date().isoformat()
        except ValueError:
            pass
    return None


def load_revenue_daily(month, up_targets):
    """Day-wise revenue target per store: revenue_daily.csv (Store Name, Date, Revenue Target) overlaid by Excel uploads."""
    out = {}
    p = os.path.join(HERE, "revenue_daily.csv")
    if os.path.exists(p):
        with open(p, encoding="utf-8-sig") as f:
            for r in csv.reader(f):
                if len(r) < 3:
                    continue
                sid = REV_NAMES.get(re.sub(r"[^a-z0-9]", "", r[0].lower()))
                d = _rev_iso(r[1])
                try:
                    v = float(str(r[2]).replace(",", ""))
                except ValueError:
                    continue
                if sid and d and d.startswith(month):
                    out.setdefault(sid, {})[d] = v
    for u in up_targets:
        fld = str(u["field"])
        if fld.startswith("revenue_day:"):
            try:
                out.setdefault(u["store_id"], {})[fld[12:]] = float(u["value"])
            except (TypeError, ValueError):
                pass
    return out


TARGET_SHEET_ID = os.environ.get("TARGET_SHEET_ID", "1mlmusiV5W-yRfIia3hN27LJWeb3oFNkSnIDRI0HY3TQ")
SHEET_NAMES = dict(REV_NAMES, kondapur="KON", somajigura="FHY", somajiguda="FHY", hsr="HSR", hsrlayout="HSR")
SHEET_KEYS = {"rev": "revenue", "aov": "atv", "bills": "orders", "foot": "footfall"}
_sheet_cache = {"t": 0, "rows": None, "err": None}


def _sheet_rows():
    """Read the owner's 'Store target' Google Sheet (Store, Date, Day, Revenue, AOV, Bills, Footfall). 10-min cache."""
    if _sheet_cache["rows"] is not None and time.time() - _sheet_cache["t"] < 600:
        return _sheet_cache["rows"]
    import io, requests
    try:   # sheet is shared "anyone with the link": plain CSV export, no auth
        r = requests.get(f"https://docs.google.com/spreadsheets/d/{TARGET_SHEET_ID}/export?format=csv&gid=0", timeout=30)
        r.raise_for_status()
        if "text/csv" not in r.headers.get("content-type", ""):
            raise RuntimeError("sheet is not public (got %s)" % r.headers.get("content-type"))
        rows = list(csv.reader(io.StringIO(r.content.decode("utf-8-sig"))))
    except Exception:
        import google.auth, google.auth.transport.requests as gtr
        creds, _ = google.auth.default(scopes=["https://www.googleapis.com/auth/spreadsheets.readonly"])
        r = gtr.AuthorizedSession(creds).get(f"https://sheets.googleapis.com/v4/spreadsheets/{TARGET_SHEET_ID}/values/A1:G2000",
                                             params={"valueRenderOption": "UNFORMATTED_VALUE", "dateTimeRenderOption": "FORMATTED_STRING"}, timeout=30)
        r.raise_for_status()
        rows = r.json().get("values", [])
    _sheet_cache.update(t=time.time(), rows=rows, err=None)
    return rows


JC_SHEET_GID = os.environ.get("JC_TARGET_GID", "2075365421")
_jc_cache = {"t": 0, "rows": None}


def load_jc_targets(month):
    """JC-wise day targets from the 'JC wise target' tab (Date, Day, Store, SM, JC, Target, Bills, Footfall)
    -> {store_id: {jc_name: {"sm": name, "d": {date: [revenue, bills, footfall]}}}}."""
    import io, requests
    try:
        if _jc_cache["rows"] is not None and time.time() - _jc_cache["t"] < 600:
            rows = _jc_cache["rows"]
        else:
            try:
                r = requests.get(f"https://docs.google.com/spreadsheets/d/{TARGET_SHEET_ID}/export?format=csv&gid={JC_SHEET_GID}", timeout=30)
                r.raise_for_status()
                if "text/csv" not in r.headers.get("content-type", ""):
                    raise RuntimeError("sheet is not public")
                rows = list(csv.reader(io.StringIO(r.content.decode("utf-8-sig"))))
            except Exception:
                import google.auth, google.auth.transport.requests as gtr
                creds, _ = google.auth.default(scopes=["https://www.googleapis.com/auth/spreadsheets.readonly"])
                r = gtr.AuthorizedSession(creds).get(f"https://sheets.googleapis.com/v4/spreadsheets/{TARGET_SHEET_ID}/values/'JC wise target'!A1:H3000",
                                                     params={"valueRenderOption": "UNFORMATTED_VALUE", "dateTimeRenderOption": "FORMATTED_STRING"}, timeout=30)
                r.raise_for_status()
                rows = r.json().get("values", [])
            _jc_cache.update(t=time.time(), rows=rows)
    except Exception as e:
        print("  jc target sheet: FAILED -", str(e)[:200])
        return {}

    def n(v):
        try:
            return float(str(v).replace(",", "").replace("₹", "").strip())
        except ValueError:
            return 0.0
    out = {}
    for r in rows[1:]:
        r = list(r) + [""] * 8
        sid = SHEET_NAMES.get(re.sub(r"[^a-z0-9]", "", str(r[2]).lower()))
        d = _rev_iso(r[0])
        jc = str(r[4]).strip()
        if not sid or not d or not d.startswith(month) or not jc:
            continue
        e = out.setdefault(sid, {}).setdefault(jc, {"sm": re.sub(r"\s*\(.*?\)", "", str(r[3])).strip(), "d": {}})
        e["d"][d] = [round(n(r[5])), round(n(r[6]), 2), round(n(r[7]), 2)]
    return out


def _jc360_sheet():
    """Store team workbook (activities, product requirements, agent-wise calling block) - see jc360_sheet.py."""
    try:
        import jc360_sheet
        return jc360_sheet.load()
    except Exception as e:
        print("  jc360 workbook: FAILED -", str(e)[:200])
        return {"weekly": {}, "activities": [], "requirements": [], "source": "none", "error": str(e)[:200]}


def load_sheet_targets(month):
    """Day-wise targets per store from the Google Sheet -> {metric: {store: {date: value}}}; AOV kept per day too.
    Returns (plans, error_text)."""
    plans = {k: {} for k in SHEET_KEYS}
    try:
        rows = _sheet_rows()
    except Exception as e:
        _sheet_cache["err"] = str(e)[:200]
        print("  target sheet: FAILED -", str(e)[:200])
        return plans, str(e)[:200]

    def n(v):
        try:
            return float(str(v).replace(",", "").replace("₹", "").strip())
        except ValueError:
            return None
    aov_n = {}
    for r in rows[1:]:
        r = list(r) + [""] * 7
        sid = SHEET_NAMES.get(re.sub(r"[^a-z0-9]", "", str(r[0]).lower()))
        d = _rev_iso(r[1])
        if not sid or not d or not d.startswith(month):
            continue
        for key, col in (("rev", 3), ("bills", 5), ("foot", 6)):
            v = n(r[col])
            if v is not None:
                m = plans[key].setdefault(sid, {})
                m[d] = m.get(d, 0) + v
        v = n(r[4])
        if v is not None:   # AOV is a rate: average it when two stores share a group
            m = plans["aov"].setdefault(sid, {})
            c = aov_n.setdefault((sid, d), 0)
            m[d] = (m.get(d, 0) * c + v) / (c + 1)
            aov_n[(sid, d)] = c + 1
    return plans, None


def load_targets(month):
    rows = []
    with open(os.path.join(HERE, "targets.csv"), encoding="utf8") as f:
        for r in csv.DictReader(f):
            r["version"] = int(r["version"])
            raw = r["target_value"].strip()
            try:
                r["target_value"] = float(raw) if raw != "" else None
            except ValueError:
                r["target_value"] = raw  # e.g. "bands"
            rows.append(r)
    # latest version per (store, month, metric)
    best = {}
    for r in rows:
        k = (r["store_id"], r["month"], r["metric"])
        if k not in best or r["version"] > best[k]["version"]:
            best[k] = r
    out = [r for r in best.values() if r["month"] == month]
    have = {(r["store_id"], r["metric"]) for r in out}
    for r in best.values():   # month "*" = default for every month that has no row of its own
        if r["month"] == "*" and (r["store_id"], r["metric"]) not in have:
            out.append(dict(r, month=month))
    return rows, out


def load_inventory(client):
    """Live stock (the same for every month): PP inventory with the live cost laid over it. Returns (inventory, meta)."""
    inv, inv_meta = load_pp_inventory(client)
    inv = overlay_live_cost(client, inv)
    inv_meta["source"] = "Cost: ds_imputed_reporting.Live_inventory (item_cost). Selling: " + str(inv_meta.get("source"))
    return inv, inv_meta


def buyer_id(phone):
    """Stable anonymous buyer id: the same customer gets the same id in every month, so a multi-month range counts
    unique buyers correctly. Keyed hash cut to 48 bits, so no phone number leaves the server."""
    key = (os.environ.get("OWNER_SECRET") or "store360").encode()
    return int(hmac.new(key, str(phone or "").encode(), hashlib.sha256).hexdigest()[:12], 16)


def build_payload(month=None, client=None, quiet=False, inventory=None):
    """Query BigQuery and return the month payload (what the dashboard loads).
    inventory: optional (inventory, meta) from load_inventory(), so several months can share one stock load."""
    now = dt.datetime.now(IST)
    month = month or now.strftime("%Y-%m")
    y, m = map(int, month.split("-"))
    S = dt.date(y, m, 1)
    E = dt.date(y, m, calendar.monthrange(y, m)[1])
    T = min(E, now.date() - dt.timedelta(days=1))
    if T < S:
        raise RuntimeError(f"No complete day yet in {month}")

    inputs = json.load(open(os.path.join(HERE, "inputs.json"), encoding="utf8"))
    cfg = inputs["config"]
    hist_n = int(cfg["inventory_history_months"])
    H0 = add_months(S, -hist_n)
    all_targets, targets = load_targets(month)

    client = client or bigquery.Client(project=PROJECT)
    up_targets, up_manual = load_uploaded(client, month)
    # Revenue, AOV, bills (orders) and footfall targets come ONLY from the day-wise Google Sheet (owner 2026-12-04);
    # the old targets.csv / revenue_daily.csv / Excel-upload values for these four are ignored.
    SHEET_ONLY = {"revenue", "atv", "orders", "footfall"}
    tmap = {(t["store_id"], t["metric"]): t for t in targets if t["metric"] not in SHEET_ONLY}
    plans, sheet_err = load_sheet_targets(month)
    rev_daily = plans["rev"]
    sheet_note = "Google Sheet 'Store target' day-wise"
    for key, metric in (("rev", "revenue"), ("bills", "orders"), ("foot", "footfall")):
        for sid, days in plans[key].items():
            tmap[(sid, metric)] = {"store_id": sid, "month": month, "metric": metric, "target_value": float(sum(days.values())),
                                   "unit": "", "version": 1, "status": "approved", "note": "%s (sum of %d days)" % (sheet_note, len(days))}
    for sid, days in plans["aov"].items():
        tmap[(sid, "atv")] = {"store_id": sid, "month": month, "metric": "atv", "target_value": float(sum(days.values()) / len(days)),
                              "unit": "INR", "version": 1, "status": "approved", "note": sheet_note + " (average of days)"}
    for u in up_targets:
        if str(u["field"]).startswith("revenue_day:") or u["field"] in SHEET_ONLY:
            continue
        try:
            val = float(u["value"])
        except (TypeError, ValueError):
            continue
        tmap[(u["store_id"], u["field"])] = {"store_id": u["store_id"], "month": month, "metric": u["field"], "target_value": val,
                                             "unit": "", "version": int(u["version"]), "status": "uploaded",
                                             "note": "Excel upload " + str(u["loaded_at"])[:16] + " by " + str(u.get("loaded_by") or "")}
    targets = list(tmap.values())
    upload_stamp = max([u["loaded_at"] for u in up_targets + up_manual], default=None)

    res = {}
    for name, sql in queries(S, T, H0, cfg["gst_divisor"], cfg["walkin_event_regex"]).items():
        try:
            res[name] = [{k: num(v) for k, v in r.items()} for r in client.query(sql).result()]
            quiet or print(f"  {name}: {len(res[name])} rows")
        except Exception as e:  # a missing optional source must not kill the build
            res[name] = None
            print(f"  {name}: FAILED - {str(e)[:160]}")
    try:
        res["inventory"], inv_meta = inventory if inventory else load_inventory(client)
        inv_meta = dict(inv_meta)
    except Exception as e:
        raise RuntimeError("Inventory load failed: " + str(e)[:150])
    for required in ("sales_daily", "footfall_daily", "history"):
        if res[required] is None:
            raise RuntimeError(f"Required query failed: {required}")

    daily = {s["id"]: {} for s in STORES}

    def put(rows, fields):
        for r in rows or []:
            cell = daily[r["store"]].setdefault(r["d"], {})
            for src, dst in fields.items():
                cell[dst] = r[src]

    put(res["sales_daily"], {"net": "rev", "rts_net": "rts", "ret_net": "ret", "invoices": "inv", "return_docs": "retdocs", "mto_billed": "mtob", "mto_billed_docs": "mtobdocs"})
    put(res["mto_daily"], {"mto_net": "mto", "mto_open_net": "mtoopen", "mto_docs": "mtodocs", "mto_open_docs": "mtoopendocs"})
    put(res["events_daily"], {"events_removed": "evt"})
    put(res["footfall_daily"], {"visits": "visits", "checkins": "checkins", "buying_visits": "buyvis", "buyers_no_checkin": "nochk"})
    put(res["schemes_daily"], {"schemes": "schemes"})
    put(res["calls_daily"], {"calls": "calls", "connected": "conn", "talk_sec": "talk"})
    put(res["appts_daily"], {"appts": "appts"})

    # Previous month, daily only, so every scorecard can be compared with the same days last month
    prev = None
    try:
        pS, pT = add_months(S, -1), S - dt.timedelta(days=1)
        pq = queries(pS, pT, H0, cfg["gst_divisor"], cfg["walkin_event_regex"])
        pdaily = {s["id"]: {} for s in STORES}
        for name, fields in (("sales_daily", {"net": "rev", "rts_net": "rts", "ret_net": "ret", "invoices": "inv", "return_docs": "retdocs"}),
                             ("mto_daily", {"mto_net": "mto", "mto_open_net": "mtoopen"}),
                             ("footfall_daily", {"visits": "visits", "checkins": "checkins", "buying_visits": "buyvis", "buyers_no_checkin": "nochk"}),
                             ("events_daily", {"events_removed": "evt"}),
                             ("schemes_daily", {"schemes": "schemes"}),
                             ("calls_daily", {"calls": "calls", "connected": "conn", "talk_sec": "talk"})):
            for r in client.query(pq[name]).result():
                r = {k: num(v) for k, v in r.items()}
                cell = pdaily[r["store"]].setdefault(r["d"], {})
                for src, dst in fields.items():
                    cell[dst] = r[src]
        prev = {"month": pS.strftime("%Y-%m"), "month_start": str(pS), "month_end": str(pT), "daily": pdaily}
    except Exception as e:
        quiet or print("  previous month failed:", str(e)[:120])

    hist_months = [add_months(H0, i).strftime("%Y-%m") for i in range(hist_n)]
    first_sale = {r["store"]: r["first_sale"] for r in res["first_sale"] or []}
    history = {s["id"]: {"months": {mm: None for mm in hist_months}, "first_sale": first_sale.get(s["id"])} for s in STORES}
    for r in res["history"]:
        history[r["store"]]["months"][r["m"]] = r["net"]

    activity_log = load_activity(client, month)
    manual = dict(inputs.get("months", {}).get(month, {}), **manual_from_uploads(up_manual))
    if activity_log is not None:                      # the table is the source: completed (not WIP) events per store
        manual["activity_counts"] = {s["id"]: sum(1 for a in activity_log if a["store_id"] == s["id"] and a["is_completed"]) for s in STORES}
    J360 = _jc360_sheet()          # store team workbook: weekly targets per store (Scheme, Store Activity ...) and the activity list
    wk_n = calendar.monthrange(y, m)[1] / 7.0
    def put_target(sid_, metric_, val_, note_):
        nonlocal targets
        targets = [t for t in targets if not (t["store_id"] == sid_ and t["metric"] == metric_)]
        targets.append({"store_id": sid_, "month": month, "metric": metric_, "target_value": float(val_), "unit": "", "version": 1, "status": "approved", "note": note_})
    for s_ in STORES:
        wm_ = ((J360.get("weekly") or {}).get(s_["id"]) or {}).get("metrics") or {}
        for key_, metric_ in (("Scheme", "schemes"), ("Store Activity", "activities")):
            wv_ = (wm_.get(key_) or {}).get("target")
            if wv_:
                put_target(s_["id"], metric_, round(wv_ * wk_n), "Store team workbook weekly target %s x %.1f weeks" % (wv_, wk_n))
        acts_ = [a for a in (J360.get("activities") or []) if a.get("store") == s_["id"] and str(a.get("date") or "")[:7] == month]
        if acts_:   # events updated in the workbook for this month/date: completed ones are the actual
            manual.setdefault("activity_counts", {})[s_["id"]] = sum(1 for a in acts_ if a.get("done"))
    if activity_log is not None:     # target = events listed for the store in this month (not cancelled); none listed -> the default stays
        for s_ in STORES:
            n_ = sum(1 for a in activity_log if a["store_id"] == s_["id"] and str(a.get("status") or "").strip().lower() not in ("cancelled", "canceled", "dropped"))
            has_wb_ = ((((J360.get("weekly") or {}).get(s_["id"]) or {}).get("metrics") or {}).get("Store Activity") or {}).get("target")
            if n_ > 0 and not has_wb_:
                targets = [t for t in targets if not (t["store_id"] == s_["id"] and t["metric"] == "activities")]
                targets.append({"store_id": s_["id"], "month": month, "metric": "activities", "target_value": float(n_), "unit": "activities", "version": 1,
                                "status": "approved", "note": "Events listed for the store this month in the activity sheet (%d)" % n_})
    amply_raw = amply_raw_rows(month, up_manual)
    amply_daily = amply_daily_from_raw(amply_raw, cfg.get("amply_names", {}))
    for sid_, days_ in manual_from_uploads(up_manual)["amply_daily"].items():
        amply_daily.setdefault(sid_, {}).update(days_)
    gbp_reviews = {}
    for r_ in res.get("gbp_reviews") or []:
        gbp_reviews.setdefault(r_["store"], {})[r_["d"]] = r_["n"]
    buyers, buyer_sales, buyer_first = {}, {}, {}          # anonymous ids (no phone numbers leave the server), stable across months
    for r_ in res.get("buyers_daily") or []:
        i_ = buyer_id(r_["ph"])
        buyers.setdefault(r_["store"], {}).setdefault(r_["d"], []).append(i_)
        buyer_sales.setdefault(r_["store"], {}).setdefault(r_["d"], []).append([i_, round(r_["net"] or 0)])
        buyer_first[i_] = r_["first"]
    sales_cat, scheme_val, ly, ageing = {}, {}, {}, {}
    for r_ in res.get("sales_cat") or []:
        sales_cat.setdefault(r_["store"], {}).setdefault(r_["d"], {})[r_["cat"]] = [round(r_["net"] or 0), int(r_["pcs_rts"] or 0), round(r_["dia"] or 0, 2)]
    for r_ in res.get("scheme_val") or []:
        scheme_val.setdefault(r_["store"], {})[r_["d"]] = [int(r_["n"] or 0), round(r_["amt"] or 0)]
    for r_ in res.get("ly_daily") or []:
        ly.setdefault(r_["store"], {})[r_["d"]] = round(r_["net"] or 0)
    for r_ in res.get("ageing") or []:
        sid_ = CODE2STORE.get(r_["company_code"])
        if sid_:
            a_ = ageing.setdefault(sid_, {})
            c_ = a_.setdefault(r_["b"], [0, 0.0])
            c_[0] += int(r_["pcs"] or 0); c_[1] = round(c_[1] + (r_["cost"] or 0))
    agent_calls = {}      # store -> person ("" = store login, no person tag) -> day -> [calls, answered, connected, talk_sec, incoming, incoming_missed]
    for r_ in res.get("calls_person") or []:
        sname = re.sub(r"[^a-z]", "", next(x["name"] for x in STORES if x["id"] == r_["store"]).lower())
        tstore = re.sub(r"[^a-z]", "", (r_.get("tag_store") or "").lower())
        person = (r_["person"] or "").strip() if tstore and (sname.startswith(tstore) or tstore.startswith(sname)) else ""   # a tag of another store is a stray: keep it on the store line
        cell = agent_calls.setdefault(r_["store"], {}).setdefault(person, {}).setdefault(r_["d"], [0, 0, 0, 0, 0, 0])
        for k_, v_ in enumerate([r_["calls"] or 0, r_["answered"] or 0, r_["connected"] or 0, round(r_["talk_sec"] or 0), r_["inc"] or 0, r_["inc_missed"] or 0]):
            cell[k_] += v_
    payload = {
        "meta": {
            "month": month, "month_start": str(S), "month_end": str(E), "data_through": str(T),
            "generated_at": now.strftime("%Y-%m-%d %H:%M IST"), "closed": T == E,
            "history_window": hist_months, "history_start": str(H0),
            "sources_ok": {k: v is not None for k, v in res.items()},
        },
        "stores": [{k: s[k] for k in ("id", "name", "codes") if k in s} | {"group": bool(s.get("group")), "has_call_login": bool(s["frejun"])} for s in STORES],
        "targets": targets,
        "revenue_daily": rev_daily,
        "orders_daily": plans["bills"],
        "footfall_daily": plans["foot"],
        "atv_daily": plans["aov"],
        "target_sheet": {"id": TARGET_SHEET_ID, "error": sheet_err},
        "gbp_reviews": gbp_reviews,
        "gbp_reviews_asof": ((res.get("gbp_reviews_asof") or [{}])[0] or {}).get("d"),
        "agent_calls": agent_calls,
        "buyers": buyers,
        "buyer_sales": buyer_sales,
        "buyer_first": buyer_first,
        "sales_cat": sales_cat,
        "scheme_val": scheme_val,
        "ly_daily": ly,
        "ageing": ageing,
        "ageing_asof": dt.datetime.now(IST).strftime("%Y-%m-%d"),
        "config": cfg,
        "owners": inputs.get("owners", {}),
        "trading_calendar": inputs.get("trading_calendar", {}),
        "manual": manual,
        "activity_log": activity_log,
        "amply_daily": amply_daily,
        "amply_raw": amply_raw,
        "uploads_at": upload_stamp,
        "daily": daily,
        "prev": prev,
        "repeat": {r["store"]: r for r in res["repeat"] or []} if res["repeat"] is not None else None,
        "history": history,
        "mto_backlog": res.get("mto_backlog"),
        "mto_backlog_from": MTO_BACKLOG_FROM,
        "mto_backlog_docs": res.get("mto_backlog_docs"),
        "inventory": res["inventory"],
        "inventory_meta": inv_meta,
        "jc": res["jc"] or [],
        "jc_schemes": res["jc_schemes"] or [],
        "jc_targets": load_jc_targets(month),
        "jc360_sheet": J360,
        "gbp": res["gbp"] or [],
        "freshness": {r["src"]: r["latest"] for r in res["freshness"] or []},
    }

    return payload


def write_all(payload, month):
    snap_dir = os.path.join(HERE, "snapshots")
    os.makedirs(snap_dir, exist_ok=True)
    json.dump(payload, open(os.path.join(snap_dir, f"{month}.json"), "w", encoding="utf8"), ensure_ascii=False)

    months = {}
    for fn in sorted(os.listdir(snap_dir)):
        if fn.endswith(".json"):
            months[fn[:-5]] = json.load(open(os.path.join(snap_dir, fn), encoding="utf8"))
    with open(os.path.join(HERE, "store360_data.js"), "w", encoding="utf8") as f:
        f.write("window.STORE360_DATA = ")
        json.dump({"latest": max(months), "months": months}, f, ensure_ascii=False, separators=(",", ":"))
        f.write(";\n")
    print(f"OK {month} -> store360_data.js ({len(months)} month(s))")



def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--month", help="YYYY-MM (default: current IST month)")
    a = ap.parse_args()
    month = a.month or dt.datetime.now(IST).strftime("%Y-%m")
    try:
        payload = build_payload(month)
    except RuntimeError as e:
        sys.exit(str(e))
    write_all(payload, month)


if __name__ == "__main__":
    main()
