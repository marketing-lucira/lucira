# Lucira Karat Allocator (Cloud Run: lucira-karat-allocator)

This folder is the exact source of the live service (revision lucira-karat-allocator-00250-j6t, 9 Dec 2026):
the code that was live in revision 00249 (all earlier changes of the team) plus the couple band / set logic.

## What the couple band / set change adds (and nothing else)
- Last step of the pick list (`generateFullPickList`): when one style of a couple pair / set is in the list, the other styles are added too.
- Cards "Couple bands" and "Sets" at the bottom of the Karat Allocator tab, with admin Edit and "Import styles (Excel / CSV)".
- SKU list: column "Added Because Of" (+ "Couple Band With", "Set With") and filters "Couple Band" / "Set".
- Server: `PUT /api/admin/linked` (validates and saves the two lists); the old Edit plan save keeps the saved lists.
- With both lists emptied the page builds exactly the same pick lists as before the change.
- `couple_set_logic.patch` = the full diff against revision 00249 (apply with `patch -p1`).

## Deploy
`DEPLOY_KARAT_ALLOCATOR.bat` (or `gcloud run deploy lucira-karat-allocator --source . --region asia-south1 --project lucirajewelry-prod`).
Always diff the live run-sources zip against this folder first: other people deploy this service too.
