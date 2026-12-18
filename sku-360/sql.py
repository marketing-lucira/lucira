"""SQL for the SKU 360 dashboard.

One SKU code here means the design-level code the website and ERP item master share,
for example LJ-PGR050-18YGPG-13 (ERP items.item_code = Shopify variant SKU = Full_sku).
A tag code such as LJ072611419 is one physical piece; TAGS maps it back to its design code.

Sources
  sales      sales_dashboard.sales_reporting           ERP invoices and returns, Oct 2025 onward
  funnel     vendor_intelligence.vendor_sku_performance_daily   GA4 PDP / cart / checkout per SKU per day
  stock      ds_imputed_reporting.Live_inventory       current stock, same table as the Looker Live Inventory report
             ornaverse_erp_inventory.stock_journal     ERP stock ledger (+ in, - out): history, refills, unit cost
  purchase   purchase.order + order_items              POs; GRN rows in the ledger point back to PO lines
  scans      Pos.estimation_item_scan                  store barcode scans for quotes
  master     ga4_data.product_master_ga4 + ornaverse_erp_master.items + vendor_sku_mapping
"""

P = "`lucirajewelry-prod"
SALES = P + ".sales_dashboard.sales_reporting`"
VSP = P + ".vendor_intelligence.vendor_sku_performance_daily`"
SJ = P + ".ornaverse_erp_inventory.stock_journal`"
ITEMS = P + ".ornaverse_erp_master.items`"
PM = P + ".ga4_data.product_master_ga4`"
VMAP = P + ".vendor_intelligence.vendor_sku_mapping`"
PO = P + ".purchase.order`"
POI = P + ".purchase.order_items`"
SCAN = P + ".Pos.estimation_item_scan`"
LIVE = P + ".ds_imputed_reporting.Live_inventory`"  # same current stock the Looker Live Inventory report shows (refreshed daily ~6 AM)
PARTY = P + ".ornaverse_erp_master.party`"
STORES = P + ".ornaverse_erp_administration.stock_in_Store`"
OVS = P + ".Lucira_Prod.Ornaverse_Vs_Shopify`"  # Shopify metafields (metal_weight, total_weight_approx_, total_number_of_diamonds) per variant
COMP = P + ".ds_imputed_reporting.product_view_table_components_unnested`"  # Shopify product components per variant (Gold / Diamond / ...)
VMETA = P + ".Lucira_Prod.Lucira_Shopify_product_variant_metafields`"  # raw Shopify variant metafields by Daton (one row per batch)
GA4D = P + ".ga4_data.ga4_data`"  # GA4 events per SKU per day with PDP views and add-to-cart

TODAY = "CURRENT_DATE('Asia/Kolkata')"

# Every SKU that sold, holds stock, or got views. Feeds search, rank in category, ABC and health score.
BENCH = f"""
WITH it AS (SELECT item_id, item_code FROM {ITEMS} WHERE item_code IS NOT NULL AND item_code != ''),
sj AS (
  SELECT it.item_code code, j.pieces, CAST(j.item_cost AS FLOAT64) cost, j.document_no
  FROM {SJ} j JOIN it USING (item_id)),
stock AS (
  SELECT code, SUM(pieces) on_hand,
    COALESCE(
      SAFE_DIVIDE(SUM(IF(document_no LIKE '%-GRN-%' AND pieces > 0 AND cost > 0, pieces * cost, 0)),
                  SUM(IF(document_no LIKE '%-GRN-%' AND pieces > 0 AND cost > 0, pieces, 0))),
      SAFE_DIVIDE(SUM(IF(pieces > 0 AND cost > 0, pieces * cost, 0)), SUM(IF(pieces > 0 AND cost > 0, pieces, 0)))
    ) unit_cost
  FROM sj GROUP BY code),
live AS (SELECT item_code code, SUM(pieces) on_hand FROM {LIVE} WHERE item_code IS NOT NULL GROUP BY 1),
sr AS (SELECT sku code, date, customer_id, document_no, qty, net, sale_type, product_name, category, sub_category, metal
       FROM {SALES} WHERE sku IS NOT NULL AND sku != ''),
sales AS (
  SELECT code, ANY_VALUE(product_name) name, ANY_VALUE(category) category, ANY_VALUE(sub_category) sub_category,
    ANY_VALUE(metal) metal,
    SUM(IF(sale_type != 'Return' AND date >= DATE_SUB({TODAY}, INTERVAL 365 DAY), qty, 0)) u365,
    SUM(IF(date >= DATE_SUB({TODAY}, INTERVAL 365 DAY), net, 0)) net365,
    SUM(IF(sale_type != 'Return' AND date >= DATE_SUB({TODAY}, INTERVAL 90 DAY), qty, 0)) u90,
    SUM(IF(sale_type != 'Return' AND date >= DATE_SUB({TODAY}, INTERVAL 365 DAY), net, 0)) sold_net365,
    SUM(IF(sale_type = 'Return' AND date >= DATE_SUB({TODAY}, INTERVAL 365 DAY), -qty, 0)) ret365,
    SUM(IF(sale_type != 'Return', qty, 0)) u_all
  FROM sr GROUP BY code),
firsts AS (SELECT code, customer_id, MIN(date) first_buy, COUNT(DISTINCT document_no) n_docs
           FROM sr WHERE sale_type != 'Return' GROUP BY code, customer_id),
later AS (SELECT DISTINCT f.code, f.customer_id FROM firsts f JOIN sr s
           ON s.customer_id = f.customer_id AND s.sale_type != 'Return' AND s.date > f.first_buy),
cust AS (SELECT f.code, COUNT(*) buyers, COUNTIF(f.n_docs >= 2) rep_same, COUNT(l.customer_id) rep_any
         FROM firsts f LEFT JOIN later l USING (code, customer_id) GROUP BY f.code),
web AS (SELECT Full_sku code, ANY_VALUE(product_name) name, ANY_VALUE(category) category,
          SUM(pdp_views) v90, SUM(add_to_cart) a90
        FROM {VSP} WHERE activity_date >= DATE_SUB({TODAY}, INTERVAL 90 DAY) GROUP BY 1),
pm AS (SELECT sku code, ANY_VALUE(product_title) title, ANY_VALUE(product_type) ptype,
          MAX(NULLIF(first_image, '')) img, MAX(NULLIF(NULLIF(purity, ''), '#N/A')) purity,
          MAX(NULLIF(NULLIF(sub_category_1, ''), '#N/A')) sub1,
          MAX(IF(bestseller = 'Bestseller', 1, 0)) bs,  -- Shopify "Bestseller" product tag
          MAX(NULLIF(gender, '')) gender  -- Women / Men / Unisex / Kids; NULL = not tagged (one value per SKU, checked 2026-12-08)
        FROM {PM} GROUP BY 1),
codes AS (SELECT code FROM sales UNION DISTINCT SELECT code FROM live WHERE on_hand > 0
          UNION DISTINCT SELECT code FROM web WHERE v90 > 0),
b AS (
  SELECT c.code,
    COALESCE(s.name, pm.title, w.name) name,
    -- Charms fold into Pendants, and Tanmaniya / Mangalsutra Chain / Mangalsutra / Mangtika share one tab (asked 2026-12-08).
    -- Done here so rank, ABC, health and peers are worked out inside the merged category too.
    CASE COALESCE(s.category, pm.ptype, w.category, 'Other')
      WHEN 'Ring' THEN 'Rings' WHEN 'Bracelet' THEN 'Bracelets'
      WHEN 'Charms' THEN 'Pendants' WHEN 'Charms & Pendants' THEN 'Pendants'
      WHEN 'Tanmaniya' THEN 'Mangalsutra & Tanmaniya' WHEN 'Mangalsutra Chain' THEN 'Mangalsutra & Tanmaniya'
      WHEN 'Mangalsutra' THEN 'Mangalsutra & Tanmaniya' WHEN 'Mangtika' THEN 'Mangalsutra & Tanmaniya'
      ELSE COALESCE(s.category, pm.ptype, w.category, 'Other') END category,
    COALESCE(s.sub_category, pm.sub1) sub_category, pm.img,
    CASE WHEN pm.purity = 'Platinium' THEN 'Platinum'
         WHEN REGEXP_CONTAINS(pm.purity, r'^(\d+KT|Platinum|999|916|Silver925)$') THEN pm.purity END purity,
    IFNULL(s.u365, 0) u365, IFNULL(s.net365, 0) net365, IFNULL(s.sold_net365, 0) sold_net365,
    IFNULL(s.u90, 0) u90, IFNULL(s.ret365, 0) ret365, IFNULL(s.u_all, 0) u_all,
    IFNULL(lv.on_hand, 0) on_hand, st.unit_cost,
    IFNULL(w.v90, 0) v90, IFNULL(w.a90, 0) a90,
    IFNULL(cu.buyers, 0) buyers, IFNULL(cu.rep_same, 0) rep_same, IFNULL(cu.rep_any, 0) rep_any,
    IFNULL(pm.bs, 0) bs, s.metal, pm.gender
  FROM codes c LEFT JOIN sales s USING (code) LEFT JOIN stock st USING (code) LEFT JOIN live lv USING (code)
  LEFT JOIN web w USING (code) LEFT JOIN pm USING (code) LEFT JOIN cust cu USING (code)),
m AS (
  SELECT *,
    SAFE_DIVIDE(sold_net365 - u365 * unit_cost, sold_net365) margin,
    SAFE_DIVIDE(ret365, u365) ret_rate,
    SAFE_DIVIDE(on_hand, u90 / 90) cover_days,
    SAFE_DIVIDE(rep_any, buyers) rep_rate
  FROM b),
r AS (
  SELECT *,
    RANK() OVER (PARTITION BY category ORDER BY net365 DESC, u365 DESC, v90 DESC) cat_rank,
    COUNT(*) OVER (PARTITION BY category) cat_n,
    SAFE_DIVIDE(net365, SUM(GREATEST(net365, 0)) OVER (PARTITION BY category)) cat_share,
    SAFE_DIVIDE(SUM(GREATEST(net365, 0)) OVER (PARTITION BY category ORDER BY net365 DESC, code ROWS UNBOUNDED PRECEDING),
                SUM(GREATEST(net365, 0)) OVER (PARTITION BY category)) cum_share,
    PERCENT_RANK() OVER (PARTITION BY category ORDER BY u90) p_sales,
    PERCENT_RANK() OVER (PARTITION BY category ORDER BY IFNULL(margin, -1)) p_margin,
    PERCENT_RANK() OVER (PARTITION BY category ORDER BY IFNULL(ret_rate, 0) DESC) p_returns,
    PERCENT_RANK() OVER (PARTITION BY category ORDER BY IFNULL(rep_rate, 0)) p_repeat
  FROM m)
SELECT code, name, category, sub_category, img, purity, u365, net365, u90, ret365, u_all, on_hand, unit_cost, v90, a90,
  buyers, rep_same, rep_any, margin, ret_rate, cover_days, rep_rate, cat_rank, cat_n, cat_share, bs, metal, gender,
  CASE WHEN net365 <= 0 THEN 'C' WHEN cum_share - SAFE_DIVIDE(net365, SUM(GREATEST(net365, 0)) OVER (PARTITION BY category)) < 0.8 THEN 'A'
       WHEN cum_share - SAFE_DIVIDE(net365, SUM(GREATEST(net365, 0)) OVER (PARTITION BY category)) < 0.95 THEN 'B' ELSE 'C' END abc,
  ROUND(100 * p_sales) s_sales, ROUND(100 * p_margin) s_margin, ROUND(100 * p_returns) s_returns, ROUND(100 * p_repeat) s_repeat,
  CASE WHEN u90 = 0 AND on_hand = 0 THEN NULL
       WHEN u90 = 0 THEN 10
       WHEN on_hand = 0 THEN 20
       WHEN cover_days < 15 THEN 50
       WHEN cover_days <= 90 THEN 100
       WHEN cover_days <= 120 THEN 75
       WHEN cover_days <= 240 THEN 45 ELSE 20 END s_stock
FROM r
"""

# tag code (one physical piece) -> design code
TAGS = f"""
SELECT DISTINCT j.sku tag, i.item_code code
FROM {SJ} j JOIN {ITEMS} i USING (item_id)
WHERE j.sku != '' AND j.sku != i.item_code AND i.item_code IS NOT NULL
"""

# Inbound GRN lines (each line is usually one piece) with the weights the vendor delivered.
# weight = gross g, net_weight = gold (metal) g, pure_weight = fine gold g, diamond_weight in carats.
GRN_WEIGHTS = f"""
SELECT DATE(j.document_date, 'Asia/Kolkata') d, j.document_no doc, j.party_id, p.party_name vendor, j.sku tag, j.pieces,
  CAST(j.weight AS FLOAT64) gross, CAST(j.net_weight AS FLOAT64) gold, CAST(j.pure_weight AS FLOAT64) fine,
  j.diamond_pieces dia_pcs, CAST(j.diamond_weight AS FLOAT64) dia_ct,
  j.color_stone_pieces cs_pcs, CAST(j.color_stone_weight AS FLOAT64) cs_ct, CAST(j.purity AS FLOAT64) purity,
  CAST(j.item_cost AS FLOAT64) cost
FROM {SJ} j JOIN {ITEMS} i USING (item_id)
LEFT JOIN (SELECT CAST(party_id AS INT64) party_id, ANY_VALUE(party_name) party_name FROM {PARTY} GROUP BY 1) p ON p.party_id = j.party_id
WHERE i.item_code = @code AND j.document_no LIKE '%-GRN-%' AND j.pieces > 0
ORDER BY j.document_date, j.stock_journal_id
"""

LIVE_STOCK = f"""
SELECT company_code co, ANY_VALUE(Store_name) store, location_name loc, SUM(pieces) pieces
FROM {LIVE} WHERE item_code = @code GROUP BY co, loc ORDER BY pieces DESC
"""

STORE_NAMES = f"SELECT DISTINCT company_code, company_name FROM {STORES} WHERE company_code IS NOT NULL"

MASTER = f"""
SELECT product_title, sku, price, product_type, sub_category_1, sub_category_2, collection, vendor, gender,
  purity, color, first_image, product_status, CAST(product_creation_date AS STRING) created, bestseller,
  total_diamond_weight, total_metal_weight, gross_weight, material_type, delivery_days
FROM {PM} WHERE sku = @code
QUALIFY ROW_NUMBER() OVER (ORDER BY product_creation_date DESC) = 1
"""

ITEM = f"""
SELECT item_id, item_code, item_name, image, CAST(creation_date AS STRING) created, reorder_level, is_disabled
FROM {ITEMS} WHERE item_code = @code
"""

VENDOR = f"SELECT vendor, mapping_status, mapping_confidence FROM {VMAP} WHERE Full_sku = @code LIMIT 3"

SALES_LINES = f"""
SELECT date, document_no, channel, store, city, state, region, sale_type, qty, gross, net, discount,
  product_name, category, sub_category, collection, metal, purity, price_band, customer_type
FROM {SALES} WHERE sku = @code ORDER BY date
"""

FUNNEL = f"""
SELECT activity_date d, SUM(pdp_views) pdp, SUM(add_to_cart) atc, SUM(begin_checkout) chk,
  SUM(ga4_purchase_events) buy, SUM(sessions) sessions, SUM(ga4_revenue) ga4_rev,
  SUM(online_quantity) onl_q, SUM(store_quantity) st_q, SUM(other_channel_quantity) oth_q
FROM {VSP} WHERE Full_sku = @code
GROUP BY d
HAVING SUM(pdp_views) + SUM(add_to_cart) + SUM(begin_checkout) + SUM(sales_quantity) > 0
ORDER BY d
"""

STOCK = f"""
SELECT DATE(j.document_date, 'Asia/Kolkata') d, j.document_date ts,
  REGEXP_EXTRACT(j.document_no, r'^([A-Z0-9]+)-') co,
  REGEXP_EXTRACT(j.document_no, r'^[A-Z0-9]+-([A-Z]+)-') doc_type,
  j.document_no, j.sku tag, j.pieces, CAST(j.item_cost AS FLOAT64) cost, j.ref_transaction_item_id ref_item
FROM {SJ} j JOIN {ITEMS} i USING (item_id)
WHERE i.item_code = @code
ORDER BY j.document_date, j.stock_journal_id
"""

# Website product page views and add-to-carts per day, from the GA4 table the user named (ga4_data.ga4_data).
GA4_PDP = f"""
SELECT event_date d, SUM(pdp_views) pdp, SUM(add_to_cart) atc, SUM(plp_impressions) imp, SUM(plp_click) clk
FROM {GA4D} WHERE sku = @code AND event_date >= '2025-05-01'
GROUP BY d HAVING IFNULL(SUM(pdp_views), 0) + IFNULL(SUM(add_to_cart), 0) + IFNULL(SUM(plp_impressions), 0) > 0
ORDER BY d
"""

# One row per sale bill: which GRN the sold piece came in on, how long it sat, and its margin on that piece's own cost.
# Sold piece -> its tag on the bill's ledger line -> the tag-issue (TGI) line that created the tag -> the GRN line it points to.
# Fallbacks: a GRN line that already carries the tag, then a GRN line with the same supplier batch.
SALE_TRACE = f"""
WITH j AS (SELECT * FROM {SJ} WHERE item_id IN (SELECT item_id FROM {ITEMS} WHERE item_code = @code)),
grn AS (SELECT transaction_item_id, document_no grn_doc, DATE(document_date, 'Asia/Kolkata') grn_date, sku tag, supplier_batch
        FROM j WHERE document_no LIKE '%-GRN-%' AND pieces > 0),
tgi AS (SELECT sku tag, ref_transaction_item_id FROM j WHERE document_no LIKE '%-TGI-%' AND pieces > 0 AND sku != ''),
outs AS (SELECT stock_journal_id, document_no, sku tag, -pieces pcs, CAST(item_cost AS FLOAT64) * -pieces cost, supplier_batch
         FROM j WHERE REGEXP_CONTAINS(document_no, r'^[A-Z0-9]+-LJ-') AND pieces < 0),
link AS (
  SELECT o.stock_journal_id, o.document_no, o.pcs, o.cost,
    COALESCE(g1.grn_doc, g2.grn_doc, g3.grn_doc) grn_doc, COALESCE(g1.grn_date, g2.grn_date, g3.grn_date) grn_date
  FROM outs o
  LEFT JOIN tgi t ON t.tag = o.tag AND o.tag != ''
  LEFT JOIN grn g1 ON g1.transaction_item_id = t.ref_transaction_item_id
  LEFT JOIN grn g2 ON g2.tag = o.tag AND o.tag != ''
  LEFT JOIN grn g3 ON g3.supplier_batch = o.supplier_batch AND IFNULL(o.supplier_batch, '') != ''
  QUALIFY ROW_NUMBER() OVER (PARTITION BY o.stock_journal_id ORDER BY g1.grn_date IS NULL, g2.grn_date IS NULL, g3.grn_date) = 1),
bill AS (SELECT document_no, STRING_AGG(DISTINCT grn_doc, ', ') grn_doc, MIN(grn_date) grn_date, SUM(pcs) pcs, SUM(cost) cost
         FROM link GROUP BY 1),
s AS (SELECT date, document_no, channel, store, SUM(qty) qty, SUM(net) net
      FROM {SALES} WHERE sku = @code AND sale_type != 'Return' GROUP BY 1, 2, 3, 4)
SELECT s.date, s.document_no, s.channel, s.store, s.qty, s.net, b.grn_doc, b.grn_date, b.pcs, b.cost
FROM s LEFT JOIN bill b USING (document_no)
ORDER BY s.date DESC, s.document_no
"""

# Every size / karat / colour SKU of the same design (code prefix such as LJ-BR0188), with
#   master weights from the Ornaverse item master, Shopify weights summed from the product components,
#   current stock, and daily sales so the page can follow the Period filter.
FAMILY = f"""
-- the page now shows this SKU only (asked 2026-12-07), so the "family" is just the code itself
WITH fam AS (SELECT @code f),
it AS (SELECT item_code code, ANY_VALUE(CAST(net_weight AS FLOAT64)) o_metal, ANY_VALUE(CAST(diamond_weight AS FLOAT64)) o_dia_ct,
          ANY_VALUE(diamond_pieces) o_dia_pcs
        FROM {ITEMS}, fam WHERE item_code = @code OR STARTS_WITH(item_code, fam.f || '-') GROUP BY 1),
-- a SKU can carry several Shopify variant ids (old and new listings); try them all plus the one Ornaverse links
vars AS (SELECT DISTINCT sku code, variant_id FROM {PM}, fam
         WHERE (sku = @code OR STARTS_WITH(sku, fam.f || '-')) AND variant_id IS NOT NULL
         UNION DISTINCT
         SELECT item_code, CAST(external_variant_id AS NUMERIC) FROM {ITEMS}, fam
         WHERE (item_code = @code OR STARTS_WITH(item_code, fam.f || '-')) AND external_variant_id IS NOT NULL),
comp AS (SELECT v.code, v.variant_id,
           SUM(IF(c.item_group_name IN ('Gold', 'Platinum', 'Silver'), c.weight, 0)) s_metal,
           SUM(IF(c.item_group_name = 'Diamond', c.weight, 0)) s_dia_ct,
           SUM(IF(c.item_group_name = 'Diamond', c.pieces, 0)) s_dia_pcs
         FROM vars v JOIN {COMP} c ON c.variant_id = v.variant_id GROUP BY 1, 2
         QUALIFY ROW_NUMBER() OVER (PARTITION BY v.code ORDER BY v.variant_id DESC) = 1),
codes AS (SELECT code FROM it UNION DISTINCT SELECT code FROM vars),
sales AS (SELECT sku code, CAST(date AS STRING) d, SUM(IF(sale_type != 'Return', qty, 0)) u, SUM(net) net
          FROM {SALES}, fam WHERE sku = @code OR STARTS_WITH(sku, fam.f || '-') GROUP BY 1, 2),
sd AS (SELECT code, ARRAY_AGG(STRUCT(d, u, net) ORDER BY d) days FROM sales GROUP BY 1),
live AS (SELECT item_code code, SUM(pieces) on_hand FROM {LIVE}, fam
         WHERE item_code = @code OR STARTS_WITH(item_code, fam.f || '-') GROUP BY 1)
SELECT c.code, it.code IS NOT NULL in_orna, it.o_metal, it.o_dia_ct, it.o_dia_pcs,
  comp.code IS NOT NULL in_shop, comp.s_metal, comp.s_dia_ct, comp.s_dia_pcs,
  IFNULL(l.on_hand, 0) on_hand, sd.days
FROM codes c LEFT JOIN it USING (code) LEFT JOIN comp USING (code) LEFT JOIN live l USING (code) LEFT JOIN sd USING (code)
ORDER BY c.code
"""

# Gold coins and silver items, kept out of the Tolerance tab:
#   code prefix LJ-GC (gold coin), LJ-SC / LJ-SB (silver coin), LJ-SLP / SLE / SLB / SLR (silver jewellery),
#   or sold as metal Silver / category Gold Coin or Silver Coin, or product master type Gold Coin / purity Silver925.
TOL_EXCLUDE = f"""
SELECT code FROM (
  -- exact prefixes only: LJ-SBR.. are gold diamond bracelets, not silver bars
  SELECT item_code code FROM {ITEMS} WHERE REGEXP_CONTAINS(item_code, r'^LJ-(GC|SC|SB|SLP|SLE|SLB|SLR)[0-9]')
    OR REGEXP_CONTAINS(item_code, r'-925SL')  -- 925 silver variants such as LJ-MBR019-925SLLGD
  UNION DISTINCT SELECT sku FROM {SALES} WHERE metal = 'Silver' OR category IN ('Gold Coin', 'Silver Coin')
  UNION DISTINCT SELECT sku FROM {PM} WHERE product_type = 'Gold Coin' OR purity = 'Silver925')
WHERE code IS NOT NULL  -- a NULL inside NOT IN would drop every row
"""

# Tolerance tab: every SKU in the Ornaverse item master that has Shopify components or goods received.
#   m0..m2 = Ornaverse master metal g / diamond ct / diamond count
#   s0..s2 = the same from Shopify components (newest variant that has components)
#   a0..a2 = average per piece actually received on GRN (what sales and inventory carry)
#   lo/hi  = lowest and highest per-GRN average (repeat purchases) ; plo/phi = lightest / heaviest single GRN line per piece
TOLERANCE = f"""
WITH it AS (SELECT item_code code, ANY_VALUE(item_name) iname, ANY_VALUE(CAST(net_weight AS FLOAT64)) m0,
              ANY_VALUE(CAST(diamond_weight AS FLOAT64)) m1, ANY_VALUE(diamond_pieces) m2
            FROM {ITEMS} WHERE item_code IS NOT NULL AND item_code != '' GROUP BY 1),
vars AS (SELECT DISTINCT sku code, variant_id FROM {PM} WHERE variant_id IS NOT NULL
         UNION DISTINCT
         SELECT item_code, CAST(external_variant_id AS NUMERIC) FROM {ITEMS} WHERE external_variant_id IS NOT NULL),
comp AS (SELECT v.code,
           SUM(IF(c.item_group_name IN ('Gold', 'Platinum', 'Silver'), c.weight, 0)) s0,
           SUM(IF(c.item_group_name = 'Diamond', c.weight, 0)) s1,
           SUM(IF(c.item_group_name = 'Diamond', c.pieces, 0)) s2
         FROM vars v JOIN {COMP} c ON c.variant_id = v.variant_id GROUP BY v.code, v.variant_id
         QUALIFY ROW_NUMBER() OVER (PARTITION BY v.code ORDER BY v.variant_id DESC) = 1),
-- Shopify metafields per variant, the query the user gave (2026-12-09). Used first; components fill any value it lacks.
ovs AS (SELECT O_Master_Item_code code,
          MAX(IF(shopify_Key = 'metal_weight', Shopify_value_st, NULL)) s0,
          MAX(IF(shopify_Key = 'total_weight_approx_', Shopify_value_st, NULL)) s1,
          MAX(IF(shopify_Key = 'total_number_of_diamonds', Shopify_value_st, NULL)) s2
        FROM {OVS} WHERE O_Master_Item_code IS NOT NULL GROUP BY 1),
pm AS (SELECT sku code, ANY_VALUE(product_title) title, ANY_VALUE(product_type) cat FROM {PM} GROUP BY 1),
-- Sync status (asked 2026-12-17): YES when the newest Shopify metafield ornaverse.components of any variant id of the SKU
-- holds {{"components": ...}}, i.e. Ornaverse master has pushed the components to Shopify; NO otherwise
meta AS (SELECT owner_id FROM {VMETA}
         WHERE namespace = 'ornaverse' AND key = 'components'
         QUALIFY ROW_NUMBER() OVER (PARTITION BY owner_id ORDER BY _daton_batch_runtime DESC) = 1
           AND JSON_QUERY(SAFE_CAST(value_st AS STRING), '$.components') IS NOT NULL),
syn AS (SELECT DISTINCT v.code FROM vars v JOIN meta ON meta.owner_id = v.variant_id),
gl AS (SELECT i.item_code code, j.document_no doc, DATE(j.document_date, 'Asia/Kolkata') d, j.pieces p,
         CAST(j.net_weight AS FLOAT64) nw, CAST(IFNULL(j.diamond_weight, 0) AS FLOAT64) dw, IFNULL(j.diamond_pieces, 0) dp
       FROM {SJ} j JOIN {ITEMS} i USING (item_id)
       WHERE j.document_no LIKE '%-GRN-%' AND j.pieces > 0 AND j.net_weight > 0),
gd AS (SELECT code, doc, MIN(d) d, SUM(p) p, SUM(nw) / SUM(p) nw, SUM(dw) / SUM(p) dw, SUM(dp) / SUM(p) dp FROM gl GROUP BY 1, 2),
g AS (SELECT code, COUNT(*) n_grn, SUM(p) g_pcs, SUM(nw * p) / SUM(p) a0, SUM(dw * p) / SUM(p) a1, SUM(dp * p) / SUM(p) a2,
        MIN(nw) lo0, MAX(nw) hi0, MIN(dw) lo1, MAX(dw) hi1, MIN(dp) lo2, MAX(dp) hi2, MAX(d) last_grn
      FROM gd GROUP BY 1),
pl AS (SELECT code, MIN(nw / p) plo, MAX(nw / p) phi FROM gl GROUP BY 1),
live AS (SELECT item_code code, SUM(pieces) oh FROM {LIVE} WHERE item_code IS NOT NULL GROUP BY 1),
sold AS (SELECT sku code, SUM(IF(sale_type != 'Return', qty, 0)) u FROM {SALES} WHERE sku IS NOT NULL GROUP BY 1)
SELECT it.code, COALESCE(pm.title, it.iname) name, pm.cat, it.m0, it.m1, it.m2,
  (ovs.code IS NOT NULL OR comp.code IS NOT NULL) in_s,
  COALESCE(ovs.s0, comp.s0) s0, COALESCE(ovs.s1, comp.s1) s1, COALESCE(ovs.s2, comp.s2) s2,
  IFNULL(g.n_grn, 0) n_grn, g.g_pcs, g.a0, g.a1, g.a2, g.lo0, g.hi0, g.lo1, g.hi1, g.lo2, g.hi2,
  CAST(g.last_grn AS STRING) last_grn, pl.plo, pl.phi, IFNULL(live.oh, 0) oh, IFNULL(sold.u, 0) sold,
  (syn.code IS NOT NULL) sync  -- see meta / syn above
FROM it LEFT JOIN comp USING (code) LEFT JOIN syn USING (code) LEFT JOIN ovs USING (code) LEFT JOIN g USING (code) LEFT JOIN pl USING (code)
LEFT JOIN pm USING (code) LEFT JOIN live USING (code) LEFT JOIN sold USING (code)
WHERE (comp.code IS NOT NULL OR ovs.code IS NOT NULL OR g.code IS NOT NULL)
  AND STARTS_WITH(it.code, 'LJ-')  -- finished jewellery only; loose stones, packaging and raw material have other codes
  AND it.code NOT IN (SELECT code FROM ({TOL_EXCLUDE}))  -- gold coins and silver are left out of the tolerance check (asked 2026-12-07)
"""

# Tolerance tab, one row per GRN line (ERP item_line_no) of every LJ- variant: weight per piece on that line, and the vendor.
# Split by line (asked 2026-12-07) so every piece received can be checked on its own.
# Each line also says where its piece is now (asked 2026-12-09): GRN line -> tag (the TGI line that points to it, or a tag on
# the GRN line itself) -> that tag's running balance in the ledger. n_i = tags still in stock (balance > 0), n_s = tags whose
# last movement out was a sale invoice (-LJ-), out_doc = last document of pieces that left some other way (repair, return to vendor).
TOL_GRN = f"""
WITH gl AS (
  SELECT j.*, i.item_code code FROM {SJ} j JOIN {ITEMS} i USING (item_id)
  WHERE j.document_no LIKE '%-GRN-%' AND j.pieces > 0 AND j.net_weight > 0 AND STARTS_WITH(i.item_code, 'LJ-')
    AND i.item_code NOT IN (SELECT code FROM ({TOL_EXCLUDE}))),
tags AS (
  SELECT DISTINCT gl.code, gl.document_no doc, CAST(gl.item_line_no AS STRING) line_no, COALESCE(t.sku, NULLIF(gl.sku, '')) tag
  FROM gl LEFT JOIN (SELECT ref_transaction_item_id, sku FROM {SJ} WHERE document_no LIKE '%-TGI-%' AND pieces > 0 AND sku != '') t
    ON t.ref_transaction_item_id = gl.transaction_item_id),
tb AS (
  SELECT sku tag, SUM(pieces) bal,
    ARRAY_AGG(IF(pieces < 0, document_no, NULL) IGNORE NULLS ORDER BY document_date DESC LIMIT 1)[SAFE_OFFSET(0)] last_out
  FROM {SJ} WHERE sku IN (SELECT tag FROM tags WHERE tag IS NOT NULL) GROUP BY 1),
st AS (
  SELECT code, doc, line_no, COUNTIF(bal > 0) n_i,
    COUNTIF(bal <= 0 AND REGEXP_CONTAINS(IFNULL(last_out, ''), r'^[A-Z0-9]+-LJ-')) n_s,
    STRING_AGG(IF(bal <= 0 AND NOT REGEXP_CONTAINS(IFNULL(last_out, ''), r'^[A-Z0-9]+-LJ-'), last_out, NULL), ', ') out_doc
  FROM tags JOIN tb USING (tag) GROUP BY 1, 2, 3),
gg AS (
  SELECT gl.code, gl.document_no doc, CAST(gl.item_line_no AS STRING) line_no,
    MIN(DATE(gl.document_date, 'Asia/Kolkata')) d, SUM(gl.pieces) p,
    SUM(CAST(gl.net_weight AS FLOAT64)) / SUM(gl.pieces) nw,
    SUM(CAST(IFNULL(gl.diamond_weight, 0) AS FLOAT64)) / SUM(gl.pieces) dw,
    SUM(IFNULL(gl.diamond_pieces, 0)) / SUM(gl.pieces) dp,
    ANY_VALUE(pt.party_name) vendor
  FROM gl LEFT JOIN (SELECT CAST(party_id AS INT64) party_id, ANY_VALUE(party_name) party_name FROM {PARTY} GROUP BY 1) pt
    ON pt.party_id = gl.party_id
  GROUP BY 1, 2, 3)
SELECT gg.*, IFNULL(st.n_s, 0) n_s, IFNULL(st.n_i, 0) n_i, st.out_doc
FROM gg LEFT JOIN st USING (code, doc, line_no)
"""

# Product photos for a code prefix typed in the Tolerance filter (shown even when the table is empty).
IMAGES = f"""
SELECT sku code, ANY_VALUE(product_title) title, MAX(NULLIF(first_image, '')) img
FROM {PM} WHERE STARTS_WITH(UPPER(sku), @q)
GROUP BY 1 HAVING img IS NOT NULL ORDER BY code LIMIT 12
"""

PURCHASE = f"""
WITH l AS (
  SELECT poi.transaction_item_id, po.document_no, DATE(po.document_date, 'Asia/Kolkata') po_date,
    DATE(COALESCE(poi.delivery_date, po.delivery_date), 'Asia/Kolkata') due_date, poi.pieces, po.party_id,
    po.document_status
  FROM {POI} poi JOIN {PO} po USING (transaction_id) JOIN {ITEMS} i ON i.item_id = poi.item_id
  WHERE i.item_code = @code),
g AS (SELECT ref_transaction_item_id, MIN(DATE(document_date, 'Asia/Kolkata')) grn_date, SUM(pieces) received
      FROM {SJ} WHERE document_no LIKE '%-GRN-%' AND ref_transaction_item_id IN (SELECT transaction_item_id FROM l)
      GROUP BY 1)
SELECT l.document_no po_no, l.po_date, l.due_date, l.pieces ordered, l.party_id, l.document_status,
  g.grn_date, g.received, DATE_DIFF(g.grn_date, l.po_date, DAY) lead_days
FROM l LEFT JOIN g ON g.ref_transaction_item_id = l.transaction_item_id
ORDER BY l.po_date
"""

SCANS = f"""
SELECT DATE(s.date, 'Asia/Kolkata') d, s.request_source src, s.company_id, s.pieces, s.quoted_amount
FROM {SCAN} s JOIN {ITEMS} i USING (item_id)
WHERE i.item_code = @code
"""

# Buyer behaviour for one SKU. Customer IDs stay in BigQuery; only counts leave.
CUSTOMERS = f"""
WITH sr AS (SELECT customer_id, date, document_no, sku FROM {SALES}
            WHERE sale_type != 'Return' AND customer_id IS NOT NULL AND customer_id != ''),
f AS (SELECT customer_id, MIN(date) first_buy, COUNT(DISTINCT document_no) n_docs
      FROM sr WHERE sku = @code GROUP BY 1),
x AS (
  SELECT f.customer_id, f.first_buy, f.n_docs,
    COUNTIF(s.date < f.first_buy) > 0 was_customer,
    MIN(IF(s.date > f.first_buy, s.date, NULL)) next_any,
    MIN(IF(s.date > f.first_buy AND s.sku = @code, s.date, NULL)) next_same
  FROM f JOIN sr s USING (customer_id) GROUP BY 1, 2, 3)
SELECT COUNT(*) buyers, COUNTIF(n_docs >= 2) rep_same, COUNTIF(next_any IS NOT NULL) rep_any,
  COUNTIF(was_customer) returning_buyers, COUNTIF(NOT was_customer) new_buyers,
  AVG(DATE_DIFF(next_any, first_buy, DAY)) days_to_next_any,
  AVG(DATE_DIFF(next_same, first_buy, DAY)) days_to_next_same
FROM x
"""

TOGETHER = f"""
WITH d AS (SELECT DISTINCT document_no FROM {SALES} WHERE sku = @code AND sale_type != 'Return')
SELECT s.sku code, ANY_VALUE(s.product_name) name, COUNT(DISTINCT s.document_no) orders, SUM(s.qty) units
FROM {SALES} s JOIN d USING (document_no)
WHERE s.sku != @code AND s.sale_type != 'Return'
GROUP BY 1 ORDER BY orders DESC, units DESC LIMIT 8
"""
