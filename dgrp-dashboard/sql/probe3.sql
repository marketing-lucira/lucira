SELECT * FROM `lucirajewelry-prod.lucira_api._sync_log` t WHERE LOWER(TO_JSON_STRING(t)) LIKE '%dgrp%' ORDER BY 1 DESC LIMIT 5
