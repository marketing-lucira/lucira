# Store Inventory Optimisation Dashboard

Built from **"Inventory Optimisation Dashboard – Screens and Logic v3"** (Gemba Concepts, 12 Dec 2026).
8 tabs: Overview, Store view, Stock type split, Excess – removal, Transfer list, Low – restock, Provision review, Settings.

## Live data (BigQuery, project `lucirajewelry-prod`)
| Spec report | Source | File |
|---|---|---|
| 1. Current stock | `ds_imputed_reporting.Live_inventory` (tag = item_line_no, `type` = purchased/consignment, document_date = received at store) | `sql/pieces.sql` |
| 2. Sales | `ornaverse_erp_administration.Sales_overview_table` Rts + Billed Returns, cost from `invoice_items` / `return_items` | `sql/sales.sql` |
| 3. Month-end stock | rebuilt in the browser: stock received by month end + cost of net sales after it (spec note) | `index.html` `loadData()` |
| 5. Product master | design code = `LJ-<design>` part of Full_sku; size = trailing `-n` | both SQL files |
| 6. Provision | default = each store's own sales mix of the last 12 months; edited on tab 8 / approved on tab 7 | saved state |

Store codes: CS1 sales → FCS (Chembur), FKO → KON (Kondapur). HO and Amazon are not stores. Coins/frames excluded.
Stores with < 12 months of sales have COGS annualised from the months available (shown as a grey `Nm` tag).

## Shared changes
Settings, provision %, confirmed removal lists, transfer approvals and restock approvals are saved for everyone in
`reporting.inv_opt_state` (one row per save = full history). Latest row wins.

## Run / deploy
```
pip install -r requirements.txt
python main.py                       # http://127.0.0.1:8080 (no login when DASH_USER unset)
gcloud run deploy inventory-optimisation --source . --region asia-south1 --project lucirajewelry-prod --allow-unauthenticated
```
Login = HTTP Basic, env `DASH_USER` / `DASH_PASS` on the Cloud Run service.

## To change logic
All calculations are in `index.html` (functions `compute`, `planTransfers`, `restockPlan`, `provSuggest`), data shape in `sql/`.
