# Store360 Scorecard

Monthly store scorecard for Lucira (10 metrics = 100 points, inventory deduction up to 10). A Flask service serves a static
single-page dashboard; the data is rebuilt from BigQuery every ~15 minutes and closed months are frozen in `snapshots/`.

**Keep this repo private: it contains store targets, daily revenue targets and closed-month store numbers.**

## Files

| File | What it does |
|---|---|
| `main.py` | Flask service: login (viewer / marketing / owner), serves the page, `/store360_data.js` (rebuilds from BigQuery, cached), upload APIs (`/api/inputs/save`, `/api/activity/*`) |
| `build_store360_data.py` | All BigQuery queries (`queries()`), targets merge, payload build (`build_payload`). Run it directly to write `snapshots/<month>.json` and `store360_data.js` |
| `store360_engine.js` | Scoring: the `METRICS` list, `scoreStore`, inventory deduction, range/pace helpers, acceptance checks |
| `store360.js` | The UI (tabs, tiles, tables, Excel import / export) |
| `index.html` | Page shell and CSS |
| `targets.csv` | Monthly targets per store and metric (orders, footfall, schemes, calls, activities, amply, ...) |
| `revenue_daily.csv` | Day-wise revenue target (Store Name, Date `01-Nov-26`, Revenue Target); owner can re-upload it in the app |
| `amply_daily.csv` | Seed for the day-wise Amply completion rate |
| `inputs.json` | Config: score bands, Amply store names, calendars, owners, GST divisor |
| `test_engine.js` | `node test_engine.js` runs the acceptance checks on the current data |

## Run locally

```
pip install -r requirements.txt
gcloud auth application-default login          # BigQuery access to lucirajewelry-prod
python build_store360_data.py                  # writes store360_data.js for the current month
python main.py                                 # or: gunicorn -b :8080 main:app
node test_engine.js                            # engine checks, must all PASS
```

Access env vars (never commit values): `DASH_USER`, `DASH_PASS` (viewer), `MKT_USER`, `MKT_PASS`, `MKT_EMAILS` (marketing),
`OWNER_EMAIL`, `OWNER_ALLOWED`, `OWNER_SECRET`, `MAIN_URL`, `OWNER_LOGIN_URL` (owner Google login via an IAP service).

## Deploy (Cloud Run, project `lucirajewelry-prod`, region `asia-south1`)

```
gcloud run deploy store360-scorecard --source . --region asia-south1 --project lucirajewelry-prod
gcloud beta run deploy store360-owner --source . --iap --no-allow-unauthenticated --region asia-south1 --project lucirajewelry-prod
```

Deploy both services after a change. Env vars stay on the services between deploys.

## Add a new metric

1. **Data**: add a query in `build_store360_data.py` `queries()` (one row per store per day is easiest), then put the rows into the
   payload (`daily[store][date]` fields, or a new top-level key like `gbp_reviews`).
2. **Score**: add an entry to `METRICS` in `store360_engine.js` (`key`, `label`, `weight`, `type`: `cumulative` | `rate` | `bands`,
   `unit`, `source`). Weights must still add up to 100, so lower another metric. Compute `r.actual` for the key inside `scoreStore`.
3. **Target**: add a row per store to `targets.csv` (`store_id,month,metric,target_value,unit,version,status,note`). A metric with no
   target shows "target pending" and earns no points.
4. **Show it**: add a column or tile in `store360.js` (`viewTiles`, `viewStoreTable`, the metrics table reads `METRICS` by itself).
5. Run `node test_engine.js` and update the acceptance checks in `store360_engine.js` (`acceptanceChecks`) if totals change.

## Business rules in the code

- Billed revenue = `Sales_overview_table` Rts + Billed Returns (Channel = Store), GST-included figures divided by `gst_divisor`.
- Revenue pace and projection follow the day-wise target (`revenue_daily.csv`); the month target is the sum of its days.
- Walk-ins = distinct phone per store per day (walk-in log check-ins + buyers), events removed.
- Inventory: cost = sum of `Live_inventory.item_cost` (not-sellable locations and allocated lines excluded); selling value from the
  PP dashboard Inventory Margin snapshot. Ceiling = 2 x six-month sales; deduction = min(10, 10 x excess / ceiling).
- Calls: FreJun outgoing calls per store login; connected = answered and talk time over 30 s. A shared login is split by person
  from the call tag ("Borivali - Name").
- Buyer reviews % = Google reviews received / distinct store buyers in the selected dates.
- Bands: Strong 90+, On Track 80+, Needs Attention 70+, else Off Track.
