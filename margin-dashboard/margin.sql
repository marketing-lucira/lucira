-- Margin Intelligence: one row per BILLED sales line (RTS + Billed Returns) with the ERP item cost of that line.
-- Billed = ornaverse_erp_administration.Sales_overview_table (owner rule: billed sale lives here, not in marketing_sale).
-- Cost   = invoice_items.item_cost of the SAME invoice line (store/ERP invoices + MarketPlace invoices), joined on document_no + item_line_no.
-- Returns have no invoice cost: use the return line's own item_cost, else the cost of the customer's earlier RTS line of the same SKU.
WITH s AS (
  SELECT *, ROW_NUMBER() OVER () AS rid
  FROM `lucirajewelry-prod.ornaverse_erp_administration.Sales_overview_table`
  WHERE Fullfillment IN ('Rts', 'Billed Returns')
),
inv AS (
  SELECT document_no, item_line_no, SUM(item_cost) AS c
  FROM (
    SELECT d.document_no, i.item_line_no, i.item_cost
    FROM `lucirajewelry-prod.ornaverse_erp_administration.invoice_items` i
    JOIN `lucirajewelry-prod.ornaverse_erp_administration.invoice` d USING (transaction_id) WHERE d.document_status != 2
    UNION ALL
    SELECT d.document_no, i.item_line_no, i.item_cost
    FROM `lucirajewelry-prod.MarketPlace.invoice_items` i
    JOIN `lucirajewelry-prod.MarketPlace.invoice` d USING (transaction_id) WHERE d.document_status != 2
  ) GROUP BY 1, 2
),
ret AS (
  SELECT d.document_no, i.item_line_no, SUM(i.item_cost) AS c
  FROM `lucirajewelry-prod.ornaverse_erp_administration.return_items` i
  JOIN `lucirajewelry-prod.ornaverse_erp_administration.return` d USING (transaction_id)
  GROUP BY 1, 2
),
skucost AS (   -- fallback when the ERP invoice line carries item_cost 0: latest costed sale of the same SKU (per piece)
  SELECT Full_sku, cost_pp FROM (
    SELECT x.Full_sku, SAFE_DIVIDE(inv.c, NULLIF(x.pieces, 0)) AS cost_pp, x.Transaction_Date AS d
    FROM s x JOIN inv USING (document_no, item_line_no)
    WHERE x.Fullfillment = 'Rts' AND inv.c > 0 AND x.gross_amount > 0)
  QUALIFY ROW_NUMBER() OVER (PARTITION BY Full_sku ORDER BY d DESC) = 1
),
prior AS (   -- return line -> latest earlier RTS line of the same customer + SKU
  SELECT r.rid, p.cost_pp
  FROM s r
  JOIN (
    SELECT x.party_id, x.Full_sku, x.Transaction_Date AS d, SAFE_DIVIDE(inv.c, NULLIF(x.pieces, 0)) AS cost_pp
    FROM s x JOIN inv USING (document_no, item_line_no) WHERE x.Fullfillment = 'Rts'
  ) p ON p.party_id = r.party_id AND p.Full_sku = r.Full_sku AND p.d <= r.Transaction_Date
  WHERE r.Fullfillment = 'Billed Returns'
  QUALIFY ROW_NUMBER() OVER (PARTITION BY r.rid ORDER BY p.d DESC) = 1
)
SELECT
  CAST(s.Transaction_Date AS STRING) AS date,
  s.document_no AS doc,
  CAST(s.item_line_no AS STRING) AS line,
  s.Fullfillment AS ful,
  s.Channel AS chan,
  s.company_code AS co,
  CAST(s.party_id AS STRING) AS party,
  s.party_name AS pname,
  s.customer_type AS ctype,
  s.city_name AS city,
  s.state_name AS state,
  s.item_group_name AS ig,
  s.type_name AS type,
  s.sub_category_1 AS sub1,
  s.sub_category_2 AS sub2,
  s.Full_sku AS sku,
  s.style_code AS style,
  s.style_name AS styleName,
  s.Product_Title AS title,
  s.metal_name AS metal,
  s.metal_color_code AS mcolor,
  s.karat_name AS karat,
  s.Vendor AS vendor,
  s.Is_Solitaire AS sol,
  s.Diamond_1_shape AS dshape,
  s.Diamond_Weight_Band AS dband,
  s.Price_Range AS price,
  s.bestseller AS best,
  s.collection_name AS coll,
  s.pieces AS pcs,
  ROUND(s.gross_amount, 2) AS gross,
  ROUND(s.discount + IFNULL(s.additional_discount, 0), 2) AS disc,
  ROUND(s.net_weight, 3) AS wt,
  ROUND(s.diamond_weight, 3) AS dwt,
  ROUND(CASE
    WHEN s.Fullfillment = 'Rts' AND (inv.c > 0 OR s.gross_amount <= 0) THEN inv.c
    WHEN s.Fullfillment = 'Rts' AND skucost.cost_pp IS NOT NULL THEN skucost.cost_pp * s.pieces
    WHEN ret.c IS NOT NULL THEN -ABS(ret.c)
    WHEN prior.cost_pp IS NOT NULL THEN -ABS(prior.cost_pp * s.pieces)
  END, 2) AS cost,
  CASE
    WHEN s.Fullfillment = 'Rts' AND (inv.c > 0 OR s.gross_amount <= 0) THEN IF(inv.c IS NULL, 'Missing', 'Invoice item cost')
    WHEN s.Fullfillment = 'Rts' AND skucost.cost_pp IS NOT NULL THEN 'Estimated: same SKU, other sale'
    WHEN ret.c IS NOT NULL THEN 'Return item cost'
    WHEN prior.cost_pp IS NOT NULL THEN 'Earlier sale of same SKU'
    ELSE 'Missing'
  END AS csrc
FROM s
LEFT JOIN inv USING (document_no, item_line_no)
LEFT JOIN ret USING (document_no, item_line_no)
LEFT JOIN prior ON prior.rid = s.rid
LEFT JOIN skucost ON skucost.Full_sku = s.Full_sku
ORDER BY s.Transaction_Date DESC, s.document_no
