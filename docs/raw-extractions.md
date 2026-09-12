# Raw social extractions

Successful public enrichments for YouTube, Instagram, TikTok, LinkedIn, Threads, and X now publish two representations together: the normalized `saved_items.payload` and a provider-specific JSON snapshot in `raw_extractions`. Each row records the source URL, platform, extractor metadata, capture time, and the JSON sources used by the adapter. A new enrichment attempt adds a new row; retrying the same queued write uses its `capture_id` and does not duplicate it. Deleting a saved item deletes its snapshots.

The snapshot is selected parsed public JSON, not the full page HTML. Credential, session, and tracking keys and token-bearing URL parameters are removed before storage. Instagram and Threads retain their selected post/profile/structured/conversation objects; other adapters retain their parsed public API, player, item, manifest, or metadata objects. Normalized payloads continue to follow schema version 1 and do not contain the raw objects.

## Test it

1. Apply the API migration from `api/`: `npm run migrate` with `DATABASE_URL` set for your database. This creates `raw_extractions`.
2. Run `npm test` in `mobile/` and `npm test` in `api/` with `TEST_DATABASE_URL` pointing at a **dedicated disposable database**. The API integration test drops test tables in that database.
3. Run `npm run test:raw:live` in `mobile/`. It fetches eight links from `docs/links.md` across all six integrated platforms and prints `ok`, normalized byte count, raw byte count, and source keys for each. Public pages can change, so investigate any failed link separately.
4. In the mobile app, save a public social link and wait for enrichment and sync. Check that the item displays normalized text and media. Repeat with links from another platform and with a video or carousel.
5. With your API bearer token, call `GET /v1/saved-items/{id}/raw-extractions`. Confirm the response has a row with the same platform and `data.sources`, while `GET /v1/saved-items` exposes only the normalized item. Re-enrich a saved item and confirm a second row appears; retrying the same queued write should leave the row count unchanged.

`api/test/fixtures/raw-extractions.json` contains small, synthetic examples of the provider JSON shapes for all six platforms. The live smoke test verifies current public responses. No UI changed, so there are no screenshots for this data-storage change.

See `docs/raw-extractions-live-run-2026-09-12.md` for the full documented-link run against Docker Postgres and inspection queries.
