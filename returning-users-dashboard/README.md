# Lucira Returning Users dashboard

Cloud Run service `lucira-returning-users` (project `lucirajewelry-prod`, region `asia-south1`).

- `main.py` - Flask app: serves `static/index.html` and the live BigQuery endpoints `/api/daily` and `/api/range`, cached 15 min. HTTP Basic login from env vars `DASH_USER` / `DASH_PASS`.
- `queries.py` - the BigQuery queries behind the endpoints.
- `sql/` - backfill / scheduled refresh ("Returning users sessions refresh", every 6 h) of the GA4 sessions table.
- `tools/` - scripts used to build the page (not deployed; see `.gcloudignore`).

Deploy:

```
gcloud run deploy lucira-returning-users --source . --region asia-south1 --project lucirajewelry-prod
```
