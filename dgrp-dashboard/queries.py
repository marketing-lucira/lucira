"""BigQuery reads for the DGRP (Lock & Key) dashboard.

Source: dataset lucirajewelry-prod.lucira_api, synced hourly from the lucira-backend Postgres
(log in lucira_api._sync_log). JSON fields are stored as STRING there. Four tables:
  dgrp_plans           one row per enrolled plan; JSON columns hold customer, product,
                       financials, installments[], cancellation, pre_closure, free_gift
  dgrp_pending_orders  one row per 10% advance Razorpay order (paid or abandoned)
  dgrp_payment_orders  one row per EMI / pre-closure Razorpay order (each modal open = a row)
  dgrp_settings        global rules row + daily reminder lease row

Every query returns plain rows; the page does the counting so filters stay instant.
Customer email is never sent to the browser and mobile numbers are masked.
"""
import json

from google.cloud import bigquery

PROJECT = "lucirajewelry-prod"
DS = "`lucirajewelry-prod.lucira_api.%s`"
LIVE = {t: DS % t for t in ("dgrp_plans", "dgrp_pending_orders", "dgrp_payment_orders", "dgrp_settings")}

_client = None


def client():
    global _client
    if _client is None:
        _client = bigquery.Client(project=PROJECT, location="asia-south1")
    return _client


def _num(col, path):
    return "SAFE_CAST(JSON_VALUE(%s, '$.%s') AS FLOAT64)" % (col, path)


def _ts(col, path):
    return "FORMAT_TIMESTAMP('%%FT%%TZ', SAFE_CAST(JSON_VALUE(%s, '$.%s') AS TIMESTAMP))" % (col, path)


def _iso(col):
    return "FORMAT_TIMESTAMP('%%FT%%TZ', %s)" % col


def _mask(col):
    # 9967337489 -> 99xxxxx489
    return ("IF(LENGTH(%s) >= 7, CONCAT(SUBSTR(%s, 1, 2), REPEAT('x', LENGTH(%s) - 5), SUBSTR(%s, -3)), %s)"
            % ((col,) * 5))


def sql_plans(t):
    return f"""
SELECT
  id, plan_code, advance_razorpay_order_id, shopify_order_name, status, is_defaulter, admin_note,
  {_iso('created_at')} AS created_at, {_iso('updated_at')} AS updated_at,
  TRIM(CONCAT(IFNULL(JSON_VALUE(customer, '$.first_name'), ''), ' ', IFNULL(JSON_VALUE(customer, '$.last_name'), ''))) AS customer_name,
  {_mask('customer_mobile')} AS mobile,
  JSON_VALUE(shipping_address, '$.city') AS city,
  JSON_VALUE(shipping_address, '$.state') AS state,
  JSON_VALUE(shipping_address, '$.pincode') AS pincode,
  JSON_VALUE(shipping_address, '$.delivery_method') AS delivery_method,
  JSON_VALUE(product, '$.title') AS product_title,
  JSON_VALUE(product, '$.sku') AS sku,
  JSON_VALUE(product, '$.product_type') AS product_type,
  JSON_VALUE(product, '$.metal_purity') AS purity,
  JSON_VALUE(product, '$.metal_color') AS metal_color,
  {_num('product', 'metal_weight')} AS metal_weight,
  {_num('product', 'diamond_carat')} AS diamond_carat,
  {_num('financials', 'original_product_price')} AS price,
  {_num('financials', 'locked_gold_rate')} AS locked_gold_rate,
  {_num('financials', 'advance_amount')} AS advance_amount,
  SAFE_CAST(JSON_VALUE(financials, '$.installment_tenure_months') AS INT64) AS tenure,
  {_num('financials', 'monthly_installment')} AS monthly_installment,
  {_num('financials', 'total_paid')} AS total_paid,
  {_num('financials', 'amount_pending')} AS amount_pending,
  SAFE_CAST(JSON_VALUE(cancellation, '$.is_cancelled') AS BOOL) AS is_cancelled,
  {_ts('cancellation', 'cancelled_at')} AS cancelled_at,
  JSON_VALUE(cancellation, '$.cancel_reason') AS cancel_reason,
  SAFE_CAST(JSON_VALUE(cancellation, '$.within_48h') AS BOOL) AS cancel_within_48h,
  {_num('cancellation', 'cancellation_fee')} AS cancellation_fee,
  {_num('cancellation', 'refund_amount')} AS refund_amount,
  SAFE_CAST(JSON_VALUE(pre_closure, '$.is_preclosed') AS BOOL) AS is_preclosed,
  {_ts('pre_closure', 'preclosed_at')} AS preclosed_at,
  {_num('pre_closure', 'closing_gold_rate')} AS closing_gold_rate,
  {_num('pre_closure', 'gold_savings_applied')} AS gold_savings,
  {_num('pre_closure', 'preclose_paid_amount')} AS preclose_paid,
  JSON_VALUE(free_gift, '$.title') AS gift_title,
  {_num('free_gift', 'value')} AS gift_value,
  JSON_VALUE(free_gift, '$.status') AS gift_status,
  shopify_order_id IS NOT NULL AS has_shopify_order,
  IFNULL(ARRAY_LENGTH(JSON_QUERY_ARRAY(shopify_payment_sync_errors)), 0) AS sync_errors,
  (SELECT JSON_VALUE(e, '$.error') FROM UNNEST(JSON_QUERY_ARRAY(shopify_payment_sync_errors)) e WITH OFFSET o
   ORDER BY o DESC LIMIT 1) AS last_sync_error,
  IFNULL(ARRAY_LENGTH(JSON_KEYS(SAFE.PARSE_JSON(dgrp_notifications))), 0) AS reminders_sent
FROM {t['dgrp_plans']}
"""


def sql_installments(t):
    return f"""
SELECT
  p.id AS plan_id,
  SAFE_CAST(JSON_VALUE(i, '$.installment_number') AS INT64) AS n,
  JSON_VALUE(i, '$.label') AS label,
  LOWER(JSON_VALUE(i, '$.status')) AS status,
  {_num('i', 'amount')} AS amount,
  {_num('i', 'paid_amount')} AS paid_amount,
  {_ts('i', 'due_date')} AS due_date,
  {_ts('i', 'paid_at')} AS paid_at,
  {_num('i', 'applied_gold_rate')} AS applied_gold_rate,
  SAFE_CAST(JSON_VALUE(i, '$.is_defaulter') AS BOOL) AS is_defaulter,
  {_num('i', 'default_rate_surcharge')} AS surcharge,
  JSON_VALUE(i, '$.razorpay_payment_id') AS payment_id
FROM {t['dgrp_plans']} AS p, UNNEST(JSON_QUERY_ARRAY(p.installments)) AS i
"""


def sql_payment_orders(t):
    return f"""
SELECT
  razorpay_order_id, kind, plan_id, installment_number,
  CAST(amount AS FLOAT64) AS amount,
  CAST(default_rate_surcharge AS FLOAT64) AS surcharge,
  is_defaulter,
  CAST(applied_gold_rate AS FLOAT64) AS applied_gold_rate,
  CAST(closing_gold_rate AS FLOAT64) AS closing_gold_rate,
  CAST(gold_savings AS FLOAT64) AS gold_savings,
  {_iso('consumed_at')} AS consumed_at,
  razorpay_payment_id IS NOT NULL AS has_payment,
  needs_review, review_reason, last_error,
  {_iso('created_at')} AS created_at
FROM {t['dgrp_payment_orders']}
"""


def sql_pending(t):
    return f"""
SELECT
  razorpay_order_id, draft_name,
  CAST(advance_amount AS FLOAT64) AS advance_amount,
  CAST(product_price AS FLOAT64) AS product_price,
  tenure_months, is_diamond,
  CAST(locked_gold_rate AS FLOAT64) AS locked_gold_rate,
  JSON_VALUE(product, '$.title') AS product_title,
  JSON_VALUE(product, '$.sku') AS sku,
  TRIM(CONCAT(IFNULL(JSON_VALUE(customer, '$.first_name'), ''), ' ', IFNULL(JSON_VALUE(customer, '$.last_name'), ''))) AS customer_name,
  {_mask("JSON_VALUE(customer, '$.mobile')")} AS mobile,
  JSON_VALUE(shipping_address, '$.city') AS city,
  {_iso('consumed_at')} AS consumed_at,
  razorpay_payment_id IS NOT NULL AS has_payment,
  needs_review, review_reason, last_error,
  {_iso('created_at')} AS created_at
FROM {t['dgrp_pending_orders']}
"""


def sql_settings(t):
    return f"""
SELECT id, data, {_iso('expires_at')} AS expires_at,
       {_iso('last_run_at')} AS last_run_at, {_iso('updated_at')} AS updated_at
FROM {t['dgrp_settings']}
"""


SYNC_SQL = """
SELECT table_name, FORMAT_TIMESTAMP('%FT%TZ', MAX(ts)) AS last_sync, ANY_VALUE(mode HAVING MAX ts) AS mode,
       ANY_VALUE(status HAVING MAX ts) AS status, ANY_VALUE(row_count HAVING MAX ts) AS row_count
FROM `lucirajewelry-prod.lucira_api._sync_log`
WHERE table_name LIKE 'dgrp%' AND ts >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 7 DAY)
GROUP BY table_name
"""


def _rows(sql):
    return [dict(r.items()) for r in client().query(sql).result()]


def load(tables=None):
    t = tables or LIVE
    out = {
        "plans": _rows(sql_plans(t)),
        "installments": _rows(sql_installments(t)),
        "payment_orders": _rows(sql_payment_orders(t)),
        "pending_orders": _rows(sql_pending(t)),
        "settings": _rows(sql_settings(t)),
    }
    if tables is None:
        try:
            out["sync"] = _rows(SYNC_SQL)
        except Exception:  # noqa: BLE001  the log is a nice-to-have
            out["sync"] = []
    for s in out["settings"]:
        try:
            s["data"] = json.loads(s["data"]) if s["data"] else {}
        except ValueError:
            pass
    return out


# ---- Sample mode: the one real plan printed in the DGRP schema guide (15 Dec 2026), run through the
# exact same SQL so the page can be checked before the BigQuery copy has rows. Never mixed with live data.
_SAMPLE_PLAN = {
    "customer": {"first_name": "Harsh", "last_name": "Tandel", "mobile": "9967337489"},
    "shipping_address": {"city": "Mumbai", "state": "Maharashtra", "pincode": "400064", "delivery_method": "delivery"},
    "product": {"title": "Lumina Marquise-Link Diamond Chain Bracelet", "sku": "LJ-BR0141-14YGLGD-7",
                "product_type": "gold_diamond", "metal_purity": "14K", "metal_color": "Yellow Gold",
                "metal_weight": 2.7, "diamond_carat": 0.162},
    "financials": {"status": "cancelled", "original_product_price": 33260, "locked_gold_rate": 7625,
                   "advance_percentage": 10, "advance_amount": 3326, "installment_tenure_months": 6,
                   "monthly_installment": 4989, "total_paid": 8315, "amount_pending": 24945},
    "installments": [
        {"installment_number": 0, "label": "10% Advance", "amount": 3326, "status": "paid",
         "due_date": "2026-12-14T08:16:15.686Z", "paid_at": "2026-12-14T08:16:15.686Z",
         "razorpay_payment_id": "pay_UBrDbLOtHGIhOp"},
        {"installment_number": 1, "label": "1st Installment", "amount": 4989, "paid_amount": 4989, "status": "paid",
         "due_date": "2027-01-14T08:16:15.686Z", "paid_at": "2026-12-14T09:16:34.814Z", "applied_gold_rate": 7625,
         "is_defaulter": False, "default_rate_surcharge": 0, "razorpay_payment_id": "pay_UBsFOMhx2jxZIf"},
    ] + [
        {"installment_number": n, "label": lbl, "amount": 4989, "status": "cancelled",
         "due_date": "2027-%02d-14T08:16:15.686Z" % (n,), "paid_at": None}
        for n, lbl in ((2, "2nd Installment"), (3, "3rd Installment"), (4, "4th Installment"),
                       (5, "5th Installment"), (6, "6th Installment"))
    ],
    "pre_closure": {"is_preclosed": False, "gold_savings_applied": 0, "preclose_paid_amount": 0},
    "free_gift": {"title": "Free Silver Diamond Pendant", "value": 10000, "eligible": True, "status": "allocated"},
    "cancellation": {"is_cancelled": True, "cancelled_at": "2026-12-15T09:42:54Z", "cancel_reason": "CUSTOMER",
                     "within_48h": True, "cancellation_fee": 0, "refund_amount": 8315},
    "shopify_payment_sync_errors": [
        {"at": "2026-12-14T09:16:35.622Z", "label": "1st Installment", "amount": 4989,
         "error": "Access denied for orderCreateManualPayment field (requires Shopify Plus / write_orders scope)."}],
}


def _j(v):
    return _q(json.dumps(v))  # JSON is stored as STRING in lucira_api


def _q(s):
    return "'" + s.replace("\\", "\\\\").replace("'", "\\'") + "'"


def sample_tables():
    p = _SAMPLE_PLAN
    plans = ("(SELECT 'ff3c91b94d43493ada7b9f55' AS id, 'DGRP-MXN00GEI-247' AS plan_code, '#4298' AS shopify_order_name,"
             " 'gid://shopify/Order/19068147368154' AS shopify_order_id, '9967337489' AS customer_mobile,"
             " 'cancelled' AS status, FALSE AS is_defaulter, '' AS admin_note,"
             " TIMESTAMP '2026-12-14 08:16:15.686' AS created_at, TIMESTAMP '2026-12-15 10:05:19.054' AS updated_at, "
             + ", ".join("%s AS %s" % (_j(p[k]), k) for k in p)
             + ", '{}' AS dgrp_notifications, 'order_UBrDRzgh7nx6zH' AS advance_razorpay_order_id)")
    pay = ("(SELECT * FROM UNNEST([STRUCT("
           "'order_UBrEEa8G4bo74l' AS razorpay_order_id, 'installment' AS kind, 'ff3c91b94d43493ada7b9f55' AS plan_id,"
           " 1 AS installment_number, NUMERIC '4989' AS amount, NUMERIC '0' AS default_rate_surcharge, FALSE AS is_defaulter,"
           " NUMERIC '7625' AS applied_gold_rate, CAST(NULL AS NUMERIC) AS closing_gold_rate, NUMERIC '0' AS gold_savings,"
           " CAST(NULL AS TIMESTAMP) AS consumed_at, CAST(NULL AS STRING) AS razorpay_payment_id, FALSE AS needs_review,"
           " CAST(NULL AS STRING) AS review_reason, CAST(NULL AS STRING) AS last_error,"
           " TIMESTAMP '2026-12-14 08:16:31' AS created_at),"
           " ('order_UBrm5Z7CrjsQc7', 'installment', 'ff3c91b94d43493ada7b9f55', 1, NUMERIC '4989', NUMERIC '0', FALSE,"
           " NUMERIC '7625', NULL, NUMERIC '0', TIMESTAMP '2026-12-14 09:16:34.794', 'pay_UBsFOMhx2jxZIf', FALSE,"
           " NULL, NULL, TIMESTAMP '2026-12-14 08:48:34.570')]))")
    pending = ("(SELECT 'order_UBrDRzgh7nx6zH' AS razorpay_order_id, '#D5665' AS draft_name, NUMERIC '3326' AS advance_amount,"
               " NUMERIC '33260' AS product_price, 6 AS tenure_months, TRUE AS is_diamond, NUMERIC '7625' AS locked_gold_rate, "
               + _j({"title": p["product"]["title"], "sku": p["product"]["sku"]}) + " AS product, "
               + _j({"first_name": "Harsh", "last_name": "Tandel", "mobile": "9967337489"}) + " AS customer, "
               + _j({"city": "Mumbai"}) + " AS shipping_address,"
               " TIMESTAMP '2026-12-14 08:16:10.504' AS consumed_at, 'pay_UBrDbLOtHGIhOp' AS razorpay_payment_id,"
               " FALSE AS needs_review, CAST(NULL AS STRING) AS review_reason, CAST(NULL AS STRING) AS last_error,"
               " TIMESTAMP '2026-12-14 08:15:47.119' AS created_at)")
    settings = ("(SELECT * FROM UNNEST([STRUCT('global-dgrp-settings' AS id, "
                + _j({"enabled": True, "advance_percentage": 10, "gold_diamond_tenure_months": 6,
                      "plain_gold_tenure_months": 3, "grace_period_days": 10,
                      "free_gift_title": "Free Silver Diamond Pendant", "free_gift_value": 10000})
                + " AS data, CAST(NULL AS TIMESTAMP) AS expires_at, CAST(NULL AS TIMESTAMP) AS last_run_at,"
                " TIMESTAMP '2026-12-15 03:30:12.410' AS updated_at),"
                " ('dgrp_reminder_lease', " + _j({"pid": 12480}) + ", TIMESTAMP '2026-12-15 04:00:00',"
                " TIMESTAMP '2026-12-15 03:30:12', TIMESTAMP '2026-12-15 03:30:12.410')]))")
    return {"dgrp_plans": plans, "dgrp_pending_orders": pending, "dgrp_payment_orders": pay, "dgrp_settings": settings}
