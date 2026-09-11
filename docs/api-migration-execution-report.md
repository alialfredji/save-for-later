# API migration execution report

Date: 2026-09-11

Branch: `feat/api-migration`

Worktree: `/Users/alialfredji/dev/vibe-code/2026-mobile-api-migration`

## Result

The code migration is complete and locally verified. The Expo application now
uses a bearer-authenticated Fastify API, PostgreSQL 16, a recoverable local-first
queue, canonical saved-item payloads, optional Groq transcription, and durable
authenticated image storage. Active mobile code and development commands no
longer depend on Supabase.

Two production-only operations remain intentionally unexecuted:

- importing the real hosted Supabase rows, because no read-only
  `SOURCE_DATABASE_URL`, `EXPECTED_SOURCE_USER_ID`, verified backup, or target
  production database was provided;
- deploying the API at its final HTTPS domain and exercising live Groq, because
  the production domain and server key were not provided.

The legacy `supabase/` source tree is retained as rollback evidence until the
production backup/import/restore gate passes and the owner explicitly approves
retirement. There is no runtime mobile import or package dependency on it.

## Implemented

- Fastify API with authenticated CRUD, idempotent creates, retry transitions,
  stable errors, rate limiting, and redacted authorization headers.
- PostgreSQL schema, explicit SQL, indexes, idempotency retention, media jobs,
  and an atomic migration runner.
- Validated provider-independent canonical contract for notes, links, and social
  captures.
- Groq multipart transcription proxy with authentication, upload bounds,
  timeout, rate limit, and secret isolation.
- SSRF-resistant image downloader, bounded redirects/bytes/MIME, checksum-based
  storage, retryable PostgreSQL jobs, interrupted-job recovery, and authenticated
  path-safe file delivery.
- Expo transport using camelCase JSON, SecureStore API configuration, authenticated
  archived images, source URL fallback, and no bundled API token.
- One-time AsyncStorage v1-to-v2 migration with recovery copies, canonical
  validation, visible failed/partial records, preserved queue IDs, and offline
  idempotency.
- Read-only, owner-scoped, keyset/batched/restartable historical importer,
  migration report, deterministic transformer, and eight sanitized fixtures.
- Docker Compose, non-root/read-only API image, PostgreSQL-local binding,
  health checks, persistent storage, log rotation, environment examples, current
  documentation, security guidance, and physical-phone instructions.

## Decisions resolved during implementation

- Repeated saves create independent items. Replaying the same create action with
  the same idempotency key returns the original item; reusing its key for a
  different body returns a conflict.
- API JSON is camelCase; snake_case is confined to PostgreSQL.
- This first personal service has no target `user_id`; source ownership is
  checked during import and discarded. Multi-user support would add accounts
  and row ownership later.
- Extraction `processStatus` is separate from media download state.
- Limits are 50 media entries, 500 comments, and 1 MiB aggregate transcript text
  per item.
- Engagement stores the latest captured snapshot only.
- Item deletion retains checksum-shared files for a later garbage collector.
- Idempotency keys and the read-only Supabase rollback window are both 30 days.

## Review findings and corrections

- Refactored Zod create/patch derivation after fixture execution exposed a
  runtime-only `.partial()` failure on a refined schema.
- Removed an accidental 100,000-character per-transcript cap so the contract
  consistently enforces the chosen 1 MiB aggregate limit.
- Ordered interrupted media-job recovery before worker polling and contained a
  possible startup rejection.
- Made migration SQL and the `schema_migrations` ledger entry atomic.
- Treated Compose's empty optional `GROQ_API_KEY` as unconfigured after the real
  container smoke test exposed an API restart loop; added a regression test.
- Removed a trailing blank line caught by `git diff --check`.

## Verification evidence

- API test suite against PostgreSQL 16: 18 passed, 0 failed, 0 skipped.
- Mobile unit suite: 78 passed, 0 failed.
- Historical migration fixtures: 8 passed, 0 failed.
- API typecheck, API/mobile lint, Prettier, build, Expo dependency check, and
  `git diff --check`: passed.
- API production dependency audit: 0 vulnerabilities.
- Docker Compose build/start: passed. `/health` returned 200 and authenticated
  `/v1/saved-items` returned 200 without a Groq key configured.
- iOS Release build installed and launched on an iPhone 16 Pro simulator. The
  Keychain settings screen connected to the local Compose API; a note created in
  the UI appeared through the API as one canonical complete note.
- Secret scan: no current tracked secret values found.
- Active mobile Supabase reference scan: zero matches.

The mobile production audit still reports 11 moderate findings through Expo's
transitive `xcode -> uuid` toolchain. The same 11 findings exist on the source
branch. npm proposes an incompatible Expo downgrade, so no forced dependency
change was made. This is an inherited build-tool risk, not a migration regression.

## Production completion gate

Follow [Historical data migration](historical-data-migration.md) only after a
verified source backup exists. Run preflight, dry-run, execute, reconciliation,
media archiving, and a real restore test. Keep Supabase read-only for 30 days,
then request explicit approval before deleting or suspending it.

For device setup and the complete acceptance matrix, follow
[Physical iPhone testing](phone-testing.md).
