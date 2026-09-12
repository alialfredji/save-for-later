# Documented link capture run — 2026-09-12

The capture script ran every unique link in `docs/links.md` for the six implemented enrichment adapters against the Docker Postgres database `save_for_later`. The repeated LinkedIn URL appears twice in the document and was captured once. The app saved 39 tagged items (IDs 28–66); all 39 have a normalized schema v1 payload and one `raw_extractions` row with `data.sources`.

| Platform | Items | Raw records | Saved item IDs |
| --- | ---: | ---: | --- |
| LinkedIn | 3 | 3 | 28–30 |
| Threads | 8 | 8 | 31–38 |
| YouTube | 5 | 5 | 39–43 |
| Instagram | 7 | 7 | 44–50 |
| X | 10 | 10 | 51–60 |
| TikTok | 6 | 6 | 61–66 |

One X link, `https://x.com/KnotsOfSol/status/2097815313454973233?s=20` (item 54), cannot produce a normalized post because the public source reports a suspended-account tombstone. Its raw record contains the public `TweetTombstone` JSON and FxTwitter's 404 JSON; its `process_status` is correctly `failed`. Several other items are `partial` because their adapters report public-data limitations, but each has raw JSON for inspection.

Substack and Reddit URLs in `docs/links.md` are not part of this run: the app currently recognizes them as shared links but has no enrichment adapter that extracts provider JSON. The Website and Pinterest sections have no concrete URLs.

To inspect all captured rows in the running Docker database:

```bash
docker exec -it api-postgres-1 psql -U save_for_later -d save_for_later
```

```sql
SELECT s.id, s.platform, s.process_status, s.source_url,
       r.captured_at, octet_length(r.data::text) AS raw_bytes
FROM saved_items s
JOIN raw_extractions r ON r.saved_item_id = s.id
WHERE 'docs-links-raw-audit' = ANY(s.tags)
ORDER BY s.id;

SELECT jsonb_pretty(r.data)
FROM raw_extractions r
WHERE r.saved_item_id = 54;
```

The first query returns all 39 links. Change `54` in the second query to any ID from 28–66 to inspect that link's provider JSON. The reproducible runner is `cd api && DATABASE_URL=... npm run capture:docs-links`; it requires a database URL and deliberately writes to that database.
