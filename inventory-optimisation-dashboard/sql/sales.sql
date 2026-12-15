-- Sales report (PDF report 2): billed RTS + billed returns (returns qty negative), store-wise, cost per piece.
-- CS1 = Chembur (FCS), FKO = Kondapur (KON). HO and Amazon are not stores. Coins/frames excluded.
WITH s AS (
  SELECT CASE company_code WHEN 'CS1' THEN 'FCS' WHEN 'FKO' THEN 'KON' ELSE company_code END AS st,
    DATE(Transaction_Date) AS d, Fullfillment AS f, pieces, Full_sku, type_name, Item_size_code, document_no, item_line_no
  FROM `lucirajewelry-prod.ornaverse_erp_administration.Sales_overview_table`
  WHERE Fullfillment IN ('Rts','Billed Returns') AND company_code NOT IN ('HO','Amazon')
    AND IFNULL(type_name, '') NOT IN ('Gold Coin','Silver Coin','Frame')
    AND DATE(Transaction_Date) >= DATE_SUB(CURRENT_DATE('Asia/Kolkata'), INTERVAL 25 MONTH)
),
inv AS (
  SELECT d.document_no, i.item_line_no, AVG(i.item_cost) AS c
  FROM `lucirajewelry-prod.ornaverse_erp_administration.invoice_items` i
  JOIN `lucirajewelry-prod.ornaverse_erp_administration.invoice` d USING (transaction_id)
  WHERE d.document_status != 2 GROUP BY 1, 2
),
ret AS (
  SELECT d.document_no, i.item_line_no, SUM(i.item_cost) AS c
  FROM `lucirajewelry-prod.ornaverse_erp_administration.return_items` i
  JOIN `lucirajewelry-prod.ornaverse_erp_administration.return` d USING (transaction_id) GROUP BY 1, 2
),
skc AS (   -- fallback: average costed sale of the same SKU, per piece
  SELECT Full_sku, AVG(SAFE_DIVIDE(inv.c, ABS(pieces))) AS pp
  FROM s JOIN inv USING (document_no, item_line_no) WHERE f = 'Rts' AND inv.c > 0 GROUP BY 1
)
SELECT s.st, FORMAT_DATE('%F', s.d) AS d,
  COALESCE(REGEXP_EXTRACT(s.Full_sku, r'^LJ-([A-Z]+[0-9]+)'), s.Full_sku) AS des,
  CASE WHEN type_name = 'Rings' THEN 'Rings' WHEN type_name = 'Earrings' THEN 'Earrings' WHEN type_name = 'Pendants' THEN 'Pendants'
       WHEN type_name IN ('Bracelets','Bangles','Bangle') THEN 'Bracelets' WHEN type_name IN ('Necklaces','Chain','Mangalsutra') THEN 'Necklaces'
       ELSE 'Others' END AS cat,
  COALESCE(Item_size_code, REGEXP_EXTRACT(s.Full_sku, r'-([0-9]+(?:\.[0-9]+)?)$')) AS size,
  type_name IN ('Rings','Bangles','Bangle') AS sized,
  ROUND(COALESCE(NULLIF(SAFE_DIVIDE(IF(s.f = 'Rts', inv.c, ret.c), ABS(s.pieces)), 0), skc.pp, 0)) AS cost,
  s.pieces AS qty, s.Full_sku AS sku
FROM s
LEFT JOIN inv ON s.f = 'Rts' AND inv.document_no = s.document_no AND inv.item_line_no = s.item_line_no
LEFT JOIN ret ON s.f != 'Rts' AND ret.document_no = s.document_no AND ret.item_line_no = s.item_line_no
LEFT JOIN skc ON skc.Full_sku = s.Full_sku
