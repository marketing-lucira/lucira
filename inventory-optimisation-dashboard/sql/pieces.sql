-- Current stock report (PDF report 1): one row per tag, all stores incl. HO. Coins/frames excluded.
SELECT company_code AS st, CAST(item_line_no AS STRING) AS tag, Full_sku AS sku,
  COALESCE(REGEXP_EXTRACT(Full_sku, r'^LJ-([A-Z]+[0-9]+)'), half_code, Full_sku) AS des,
  CASE WHEN type_name = 'Rings' THEN 'Rings' WHEN type_name = 'Earrings' THEN 'Earrings' WHEN type_name = 'Pendants' THEN 'Pendants'
       WHEN type_name IN ('Bracelets','Bangles','Bangle') THEN 'Bracelets' WHEN type_name IN ('Necklaces','Chain','Mangalsutra') THEN 'Necklaces'
       ELSE 'Others' END AS cat,
  COALESCE(item_size_name, REGEXP_EXTRACT(Full_sku, r'-([0-9]+(?:\.[0-9]+)?)$')) AS size,
  type_name IN ('Rings','Bangles','Bangle') AS sized,
  ROUND(IFNULL(item_cost, 0)) AS cost,
  FORMAT_DATE('%F', DATE(document_date)) AS recv,          -- date received at this store
  type AS stype                                            -- purchased / consignment
FROM `lucirajewelry-prod.ds_imputed_reporting.Live_inventory`
WHERE company_code IS NOT NULL AND IFNULL(type_name, '') NOT IN ('Gold Coin','Silver Coin','Frame')
