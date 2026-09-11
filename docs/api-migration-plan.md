# Supabase to Fastify API migration plan

Status: proposed for review  
Date: 2026-09-11

## 1. Outcome

Replace the mobile application's direct Supabase dependency with a small TypeScript Fastify API backed by PostgreSQL 16. The API becomes the only component allowed to read or write PostgreSQL, call Groq, archive remote images, or serve archived files.

The final runtime is:

```text
Expo mobile app
  | HTTPS + bearer token
  v
Fastify API
  |-- PostgreSQL 16
  |-- local image archive
  `-- Groq transcription API
```

The mobile app keeps its local-first cache, offline publishing queue, share handling, platform adapters, social extraction, and on-device speech recognition.

This migration also adopts the canonical item contract in [social-item-normalization-plan.md](./social-item-normalization-plan.md). Historical Supabase rows and any pending local mobile records must be transformed into that contract, so old notes remain visible through the new application rather than merely being copied as legacy JSON.

Supabase is removed from code, commands, configuration, dependencies, and active documentation after the data and application cutover are verified.

## 2. Sources of truth and coordination rule

This plan owns the backend replacement, transport boundary, deployment, storage, historical import, and Supabase removal.

`docs/social-item-normalization-plan.md` owns:

- the `saved_items` domain columns;
- the canonical payload shape;
- the meanings of `item_type`, `platform`, and `process_status`;
- user-owned versus processor-owned fields;
- platform adapter output;
- normalization and legacy-payload mapping rules.

Do not create a second competing saved-item schema in `api/`. If the normalization contract changes, update its document and fixtures first, then adapt the API migration plan and implementation to it. The API schema, request validation, migration command, mobile adapters, and rendering tests must all use the same contract version.

The API migration must not start its production database migration while another branch or session is still changing the canonical schema. Merge and review those changes first.

## 3. What exists today

### Supabase surface

The repository currently uses only:

- anonymous Supabase authentication persisted in `AsyncStorage`;
- CRUD against one `public.saved_items` table;
- row-level security tied to the anonymous Supabase user;
- one `transcribe-audio` Edge Function that validates the session and forwards audio to Groq.

There is no Supabase Storage usage, realtime subscription, database RPC, or other Edge Function.

### Current source schema

The current Supabase table has `id`, `user_id`, timestamps, `payload`, and `tags`. This is the migration source only. It is not the target model.

The target `saved_items` model is the normalized model described in `docs/social-item-normalization-plan.md`, including:

- `id`;
- `item_type`;
- nullable `platform`;
- nullable `source_url`, `canonical_url`, and `platform_item_id`;
- `process_status`;
- `annotation`;
- normalized `payload` with `schemaVersion`;
- `tags`;
- timestamps.

The first version is single-user. The target does not need `user_id` or `legacy_user_id`. Source `user_id` is inspected during migration to ensure records belong to the expected account, then discarded from the target.

### Current mobile behavior to preserve

- Items appear immediately from `AsyncStorage`, without waiting for a network request.
- Creates, updates, and deletes are queued, retried every 15 seconds, and retried when connectivity returns.
- Pending local changes win during refresh.
- A successful create supplies its server ID to later updates and deletes.
- Share captures are saved first and enriched on the phone afterward.
- Platform extraction for YouTube, Instagram, TikTok, LinkedIn, Threads, and X remains modular.
- On-device speech recognition remains on the phone.
- Groq transcription goes through the server.
- Remote media URLs currently render directly and can expire.

## 4. Scope

### In scope

- A lowercase `api/` TypeScript project using Fastify.
- PostgreSQL 16 in `api/docker-compose.yml`.
- The normalized `saved_items` schema from the normalization plan.
- CRUD endpoints for normalized notes, links, and social items.
- A Groq-backed transcription endpoint.
- Durable local archiving of normalized images, avatars, covers, and video/GIF thumbnails.
- Authenticated file delivery and download.
- A deterministic migration of existing Supabase rows into the normalized model.
- A one-time migration of cached and pending mobile records into the normalized model.
- Replacing every mobile Supabase call with the API.
- Repository-wide command, configuration, test, comment, and documentation alignment.
- Removing Supabase after verification and a rollback window.

### Out of scope

- Moving platform extraction from the phone to the API.
- Downloading social-platform video or audio files.
- Multi-user accounts, signup, OAuth, roles, or row ownership.
- Redis, a separate worker service, an ORM, object storage, Kubernetes, or a generated client.
- Adding provider-shaped payloads or platform-specific database tables.
- Redesigning the normalized contract inside this migration plan.

## 5. Proposed repository structure

```text
api/
  src/
    app.ts                    # constructs Fastify for runtime and tests
    server.ts                 # loads config and listens
    config.ts                 # validates server-only environment variables
    auth.ts                   # bearer-token verification
    db.ts                     # small PostgreSQL connection pool
    errors.ts                 # stable JSON error responses
    contracts/
      saved-item.ts           # server validation for the canonical contract
    routes/
      health.ts
      saved-items.ts
      transcriptions.ts
      files.ts
    media/
      candidates.ts           # reads canonical media fields only
      download.ts             # bounded, SSRF-safe image downloader
      worker.ts               # processes PostgreSQL-backed jobs
  migrations/
    001_initial.sql
  scripts/
    migrate-supabase.ts       # read-only source to normalized target
  test/
    fixtures/                 # representative legacy and normalized items
  .env.example
  .gitignore
  Dockerfile
  docker-compose.yml
  package.json
  tsconfig.json
```

Keep SQL and route behavior explicit. An ORM or repository abstraction is unnecessary at this scale.

## 6. Data model

### `saved_items`

Implement the target columns and checks from the normalization plan. Important boundaries are:

- `item_type` is `note`, `link`, or `social`.
- `platform` is metadata, nullable for notes and generic links, and is not a database enum.
- `annotation` and `tags` are user-owned.
- `payload`, `process_status`, and canonical source fields are processor-owned.
- `payload` contains one provider-independent canonical shape.
- `process_status` is authoritative and is not duplicated in `payload`.
- provider-specific JSON does not become a permanent rendering contract.
- preserve existing source IDs during import so cached records can reconcile with server records.

Do not add either of these fields:

- `legacy_user_id`: source ownership is migration-only evidence, not target application data;
- `client_id`: the prior proposal meant an offline request identifier, not the application identity, and does not belong in the domain table.

### Idempotent offline creates

The mobile queue can retry a create after the server committed it but before the response reached the phone. This still needs protection against duplicates.

- Reuse the queue action's existing unique ID as the `Idempotency-Key` HTTP header.
- Record completed create keys in a small API-internal `idempotency_keys` table with the resulting `saved_item_id` and creation time.
- A repeated key returns the same saved item.
- Keep this transport concern out of `saved_items` and out of the canonical payload.
- Periodically remove old keys only after a retention period longer than any plausible offline queue lifetime.

This is not an application client ID and does not identify a user or device.

### Media jobs

The canonical payload already stores `sourceUrl`, `storagePath`, `thumbnailSourceUrl`, and `thumbnailStoragePath`. Do not create a second permanent asset representation that competes with it.

Use a small internal `media_download_jobs` table only for durable work state:

```text
id
saved_item_id
media_id or canonical field path
role                 # image, thumbnail, or avatar
source_url
status               # pending, downloading, failed
attempts
last_error
created_at
updated_at
```

When a download succeeds, update the correct canonical `storagePath` field and remove or mark the internal job complete. Download failures become structured `payload.processing.issues` using the normalization plan's `media_download` stage and stable error codes.

## 7. API contract

All application routes use `/v1`. Errors use `{ "error": { "code": "...", "message": "..." } }`.

| Method | Route | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Unauthenticated liveness check without configuration details |
| `GET` | `/v1/saved-items` | Return normalized items newest first |
| `POST` | `/v1/saved-items` | Create a normalized item, with `Idempotency-Key` |
| `PATCH` | `/v1/saved-items/:id` | Update allowed normalized columns and payload sections |
| `DELETE` | `/v1/saved-items/:id` | Delete an item and handle its archived files per policy |
| `POST` | `/v1/saved-items/:id/process/retry` | Mark failed or partial processing for a controlled retry |
| `POST` | `/v1/transcriptions` | Accept multipart audio and return `{ text }` |
| `GET` | `/v1/files/*` | Stream an authenticated file addressed by canonical `storagePath` |

### What the API understands

The API understands the canonical contract:

- the item type;
- the platform key and stable platform item ID;
- canonical payload `schemaVersion`;
- ownership rules for annotation/tags versus processor fields;
- generic media, author-avatar, transcript, comment, link, engagement, and processing sections.

The API does not parse provider-specific TikTok, Instagram, YouTube, X, LinkedIn, or Threads response shapes. Mobile adapters normalize those shapes before persistence. Adding a platform registers a mobile adapter and platform metadata; it must not add an API route branch, table, or renderer branch.

### Validation

- Validate database columns and the canonical payload on every write.
- Accept only supported `schemaVersion` values.
- Enforce bounded JSON body size, tag count/length, media count, comment count, transcript size, and strings.
- Begin with a 2 MB JSON body limit and adjust only from measured fixtures.
- Preserve absent optional data as absent; do not turn missing engagement into zero.
- Reject provider-shaped fields that leak through the adapter boundary once strict canonical writes are enabled.
- Return `404` for missing rows, `400` for invalid input, `401` for invalid auth, and `409` for an unsupported contract version or prohibited state transition.

## 8. Authentication

The initial service is personal and single-user. Use one random bearer token rather than rebuilding Supabase Auth.

- Generate at least 32 random bytes on the server.
- Store it only in the API environment and the phone's OS keychain through `expo-secure-store`.
- Never place it in source control, `app.json`, or an `EXPO_PUBLIC_*` variable.
- Add a minimal first-run settings screen where the API URL and token can be pasted or scanned.
- Send `Authorization: Bearer <token>` on every `/v1` request, including file rendering.
- Compare tokens in constant time and redact authorization headers from logs.
- Keep `/health` public and return only `{ status: "ok" }`.
- Terminate TLS at the existing reverse proxy before exposing the domain.

This is appropriate only for one trusted user and personal devices. Multi-user use requires real accounts and row ownership later.

Add a modest global rate limit and a tighter transcription limit because transcription spends Groq quota.

## 9. Normalization and platform handling

### Mobile adapter boundary

Each platform adapter keeps the contract defined by the normalization plan:

```text
canHandle(url)
identify(url)
extract(identity, dependencies)
```

The adapter maps provider data to canonical sections. The shared mobile pipeline owns save-first behavior, processing transitions, retries, and sending normalized updates through the API.

### Notes, links, and social items

- A personal note stores its text only in `annotation`; its payload begins with `schemaVersion` and no duplicated content text.
- A generic link stores the original URL, canonical URL when known, user annotation, and normalized extracted content.
- A social item stores `platform`, `platform_item_id`, the source and canonical URLs, user annotation, and the same normalized payload shape for every platform.

Platform differences are represented by missing optional canonical fields, not separate schemas. For example, a post without comments omits comments; a video can carry its own transcript; a carousel remains one ordered media array.

### Processing ownership

- The phone currently performs identity and extraction.
- The API persists canonical data, archives images, updates media storage paths/issues, and performs Groq transcription.
- On-device transcription remains local.
- Background media writes must never replace `annotation` or `tags`.
- Processing updates must target only the relevant canonical section so concurrent user edits are preserved.

## 10. Durable image storage

### Canonical candidates

Archive only explicitly modeled image fields from the normalized contract:

- `payload.author.avatar.sourceUrl`;
- image entries' `sourceUrl`;
- video/GIF entries' `thumbnailSourceUrl`;
- any future canonical cover or thumbnail field added to the normalization contract.

Do not recursively walk arbitrary JSON for URLs. Do not download social video or audio. Candidate discovery contains no platform-specific branches.

### Storage layout

- Configure `MEDIA_ROOT`, mounted to a host path such as `/srv/save-for-later/media`.
- Store content-addressed files under safe relative paths.
- Derive extensions from validated MIME types, not remote filenames.
- Deduplicate identical bytes by checksum.
- Write the relative path to the matching canonical `storagePath` or `thumbnailStoragePath`.
- Keep media files out of Git.
- Use a bind mount so files are easy to inspect, copy, and back up.

### Download lifecycle

1. Persist the normalized item first.
2. Upsert internal jobs for canonical image candidates without delaying the response.
3. A small loop in the Fastify process claims pending jobs from PostgreSQL.
4. Download to a temporary file, validate, hash, atomically rename, and update the canonical storage path.
5. Record bounded structured issues and retry a few times with backoff.
6. Reset stale `downloading` jobs after a process restart.

PostgreSQL is the queue; Redis and another worker container are unnecessary.

### Download defenses

Remote URLs are untrusted input. The downloader must:

- accept only `http:` and `https:`;
- reject credentials in URLs;
- reject loopback, private, link-local, multicast, and reserved IPv4/IPv6 ranges;
- repeat resolution and validation for every bounded redirect;
- enforce connection and total timeouts;
- cap redirects and bytes;
- accept only allowed image MIME types and verify signatures where practical;
- generate every local filename;
- avoid logging secrets or response bodies.

Start with a 20 MB image limit and two concurrent downloads, both configurable.

### Rendering, deletion, and backup

- Rendering prefers an authenticated API URL derived from `storagePath`, then falls back to `sourceUrl`.
- `GET /v1/files/*` validates the bearer token, normalizes the requested path, and never permits traversal outside `MEDIA_ROOT`.
- Send safe content type/length, checksum-based ETag, cache headers, and content disposition.
- The original provider URL remains in the payload even after download.
- Database dumps and the media directory form one backup set.
- File deletion behavior remains a pre-implementation decision because shared checksummed files may be referenced by more than one item.

## 11. Transcription

Move the Edge Function into `POST /v1/transcriptions`:

- require bearer authentication;
- accept one multipart audio file;
- retain current extension/MIME validation and the 25 MB limit;
- keep `GROQ_API_KEY` server-only;
- call Groq `whisper-large-v3-turbo` with JSON output;
- return trimmed text;
- use stable invalid-upload, unavailable, timeout, and upstream error codes;
- log request ID and status, never audio bytes, transcript text, auth, or secrets;
- always remove temporary uploads.

The current Expo recording and multipart upload code stays; only the URL and auth source change.

Transcripts produced for captured social videos follow the normalized rule: they belong to the corresponding media entry rather than a top-level provider-specific field.

## 12. Mobile changes

### Transport adapter

Replace `mobile/lib/supabase.js` with `mobile/lib/api.js` exposing a similarly narrow interface:

- `getSavedItems()`;
- `createSavedItem(item, idempotencyKey)`;
- `updateSavedItem(item, changes)`;
- `deleteSavedItem(id)`;
- `retryProcessing(id)`;
- `transcribeAudio(uri)`;
- `fileUrl(storagePath)`;
- `checkApiConnection()`.

### Local-first state and queue

- Keep AsyncStorage, queue compaction, connectivity listener, retry timer, and pending-item precedence.
- Use the queue action ID as `Idempotency-Key` for creates.
- Treat replayed creates as success and propagate the returned database ID to later actions.
- Preserve pending local updates during server refresh.
- Keep existing fingerprint repair only for upgrading old queued data; new writes use HTTP idempotency.

### Local cache migration

The database import does not cover unsynced phone state. Add a versioned, one-time AsyncStorage migration that:

- backs up the old local item and queue values under versioned recovery keys;
- transforms cached notes, links, and social captures with the same deterministic mapping used for Supabase rows;
- moves personal `payload.text` to `annotation`;
- upgrades queued create/update snapshots to the canonical contract;
- retains queue IDs for idempotency;
- validates every transformed record before replacing active storage;
- leaves an untransformable record visible with `process_status: failed` or `partial` and a structured migration issue instead of discarding it.

### Adapter and UI normalization

- Refactor all six current adapters to return canonical fields directly.
- Make the capture pipeline the only place that writes processing state.
- Render note text from `annotation` and source text from `payload.content.text`.
- Render every platform through shared canonical components.
- Match media by canonical ID and prefer `storagePath` or `thumbnailStoragePath`.
- Keep raw/debug inspection bounded and canonical; provider responses remain fixtures or sanitized diagnostics, not normal UI data.

### Configuration and packages

- Replace Supabase URL/key variables with `EXPO_PUBLIC_API_URL` for the non-secret development URL.
- Store the token and user-entered production URL in SecureStore.
- Add `expo-secure-store` using the exact Expo SDK 57 documentation before mobile implementation.
- Remove `@supabase/supabase-js` and remove `react-native-url-polyfill` if nothing else imports it.
- Retain AsyncStorage, Expo FileSystem, Expo Fetch, and Expo Network.
- Document simulator, LAN-device, and public HTTPS URLs separately.

## 13. Docker and deployment

`api/docker-compose.yml` contains only:

- `postgres`: `postgres:16`, health check, environment credentials, persistent storage;
- `api`: built Fastify image, dependent on healthy PostgreSQL, with the media bind mount.

Rules:

- `postgres:16` follows PostgreSQL 16 patch releases on deliberate pulls; record the deployed image digest for rollback.
- Do not expose PostgreSQL publicly. Bind to `127.0.0.1` only for development or use `docker compose exec`.
- Expose Fastify only to the existing reverse proxy or a localhost port.
- Run the API as non-root with a read-only container filesystem except media and temporary paths.
- Add health checks, graceful shutdown, restart policy, and log rotation.
- Keep TLS and domain routing in the existing reverse proxy, outside this Compose file.
- Keep database credentials, API token, Groq key, and migration source URL out of YAML and Git.

Server-only environment variables:

```text
HOST
PORT
DATABASE_URL
API_TOKEN
GROQ_API_KEY
MEDIA_ROOT
MAX_IMAGE_BYTES
MEDIA_DOWNLOAD_CONCURRENCY
```

## 14. Historical Supabase migration

The migration goal is not a raw copy. Every historical note must be readable through canonical application code after cutover.

Implement `api/scripts/migrate-supabase.ts` using a read-only Supabase PostgreSQL connection and the target `DATABASE_URL`.

### Contract fixtures first

Before touching production data:

1. Freeze the target schema version.
2. Capture sanitized legacy fixtures for personal notes, generic links, and all six supported social platforms.
3. Implement the deterministic mappings from the normalization plan.
4. Test each fixture's resulting columns, content, author, engagement, media/transcript association, comments, links, processing status, and issues.
5. Decide repeated-save behavior before adding any platform/source uniqueness constraint.

### Preflight and backup

1. Take a full Supabase database backup and a separate `saved_items` export.
2. Count rows, group by source `user_id`, record ID/timestamp ranges, and inspect nullability.
3. Confirm the expected single owner. Stop if unexpected owners exist; do not merge them silently.
4. Inventory each detected legacy payload version/platform and unknown shape.
5. Start target PostgreSQL 16 and apply the final normalized schema.

### Transform and import

For each source row, ordered by ID:

1. Preserve the original `id`, `created_at`, `updated_at`, and tags.
2. Move personal-note `payload.text` into `annotation`.
3. Classify supported platforms as `social`, unsupported/generic URLs as `link`, and URL-less personal items as `note`.
4. Derive source URL, canonical URL, platform, and platform item ID from existing identity/capture fields.
5. Normalize content text, author, engagement, media, transcripts, comments, links, and processing issues exactly as defined in the normalization plan.
6. Associate a transcript with its corresponding video entry.
7. Preserve the original source URL even when a canonical URL exists.
8. Set the canonical `schemaVersion` and validate the complete target record.
9. Insert in bounded transactions and reset the target identity sequence after the largest imported ID.

The source Supabase project and export retain legacy payloads during the rollback window. The target database should contain the canonical model, not permanent provider-shaped compatibility fields.

If a row cannot be completely normalized, import all recoverable user data, mark it `partial` or `failed`, attach a stable migration issue, and include it in the migration report. Never silently skip a row.

### Verify

- Compare source and target row counts and IDs.
- Compare preserved timestamps and tags.
- Require `source rows = complete + partial + failed target rows` in the migration report.
- Require every target row to pass canonical runtime validation.
- Manually inspect personal notes, generic links, and each supported platform.
- Verify old records render through the same shared components as new records.
- Run media archiving for imported canonical image candidates.
- Verify list, create, annotate, tag, delete, offline retry, enrichment, transcription, and file rendering.

Keep Supabase read-only during verification. Do not dual-write; it adds conflict machinery without value for this personal application.

## 15. Documentation, commands, and naming cutover

Documentation alignment is a required migration deliverable, not optional cleanup.

### Rewrite active entry points

- `README.md`: replace prerequisites, setup, development, database access, environment, deployment, and troubleshooting with Fastify/PostgreSQL commands.
- `docs/transcription.md`: replace Edge Function setup, URLs, auth, serving, and deployment with the API flow.
- `NOTE.md`: remove or update Supabase start/function/sync notes so it cannot be mistaken for current instructions.
- `mobile/.env.example`: replace Supabase URL/key with API URL guidance and explain secure token provisioning.
- Add `api/.env.example` containing placeholders only.
- Add focused `api/README.md` only if the root README would otherwise become unwieldy; avoid duplicating commands in two places.

### Update the whole repository

- Replace root `supabase:*` scripts with small `api:*` and `db:*` scripts.
- Remove the root Supabase CLI dependency and update the root lockfile.
- Remove the mobile Supabase SDK and update the mobile lockfile.
- Rename code symbols, user-facing errors, accessibility labels, comments, and tests that say Supabase or incorrectly say cloud when they now mean the personal API/server.
- Update architecture diagrams and file lists in capture reports where they describe active integration points.
- For historical audit/report documents, either update the active recommendation or add a clear historical banner. Do not rewrite past facts as if they never occurred.
- Update `.gitignore` for `api` environment files, local media, PostgreSQL data, dumps, and backups.
- Update security documentation with token provisioning, rate limiting, SSRF, file-path, Docker exposure, backup, and restore checks.

### Documentation acceptance gate

Run a repository-wide case-insensitive search for:

```text
supabase
EXPO_PUBLIC_SUPABASE
functions/v1
auth.uid
supabase:start
supabase:functions
```

Every remaining match must be one of:

- an intentionally retained historical document with a clear banner;
- the one-time migration script/documentation;
- a rollback artifact excluded from normal setup.

No normal development command, current architecture instruction, runtime import, environment example, or deployment guide may still point to Supabase.

## 16. Supabase removal

After data, application, media, and documentation verification:

- delete `mobile/lib/supabase.js` after all callers use `mobile/lib/api.js`;
- remove Supabase dependencies and scripts;
- remove `supabase/config.toml`, migrations, Edge Function, and environment example;
- remove obsolete ignore rules;
- archive the source schema and migration report with the backup if needed;
- keep the hosted Supabase project read-only for the agreed rollback window;
- delete or suspend it only after a restore test and explicit final approval.

Do not delete the current Supabase SQL or function before the target schema, transformer fixtures, and verified backup exist.

## 17. Implementation phases

### Phase 0: reconcile the canonical contract

- Merge and review `docs/social-item-normalization-plan.md` and its schema changes.
- Resolve its open behavioral decisions.
- Add representative legacy and canonical fixtures.
- Define one supported payload `schemaVersion` and validation rules.

Exit: mobile, API, database, and migrator have one unambiguous contract.

### Phase 1: API and PostgreSQL

- Create lowercase `api/`, TypeScript configuration, Dockerfile, and Compose.
- Add normalized SQL migrations and a minimal migration runner.
- Implement auth, health, saved-item CRUD, HTTP idempotency, errors, validation, and redacted logging.
- Add unit and PostgreSQL integration tests.

Exit: normalized CRUD works only through Fastify and PostgreSQL is not publicly exposed.

### Phase 2: normalize current mobile code

- Refactor adapters and pipeline to emit the canonical model.
- Update shared UI rendering and editing ownership.
- Add the one-time AsyncStorage/queue migration.
- Keep local-first tests passing and add canonical fixtures.

Exit: new and locally cached items use one provider-independent shape.

### Phase 3: mobile API cutover in development

- Add secure URL/token provisioning and `mobile/lib/api.js`.
- Send queue action IDs as `Idempotency-Key`.
- Switch CRUD and Groq transcription to the API.
- Test unauthorized, timeout, replay, offline, and recovery paths.

Exit: all mobile database operations and Groq calls use the local API; Supabase is source/rollback only.

### Phase 4: image archive

- Add canonical candidate discovery, durable jobs, safe downloader, storage-path updates, and authenticated file serving.
- Make shared renderers prefer archived files.
- Test SSRF, redirects, MIME/size limits, deduplication, interruption, retry, and backup/restore.

Exit: normalized images and thumbnails remain readable after provider URLs expire.

### Phase 5: historical import and production cutover

- Back up and inventory Supabase.
- Transform and import every row with a migration report.
- Deploy behind the local server's HTTPS domain.
- Configure the phone and run the complete acceptance checklist.

Exit: all historical notes render in the normalized application, checks reconcile, and new traffic uses only Fastify.

### Phase 6: repository alignment and retirement

- Rewrite active documentation and commands.
- Remove Supabase code, packages, configuration, and stale naming.
- Run tests, lint, formatting, dependency audit, secret scan, security review, and documentation search gate.
- Retain a tested rollback backup, then retire Supabase after explicit approval.

Exit: no active runtime, development workflow, or current documentation depends on Supabase.

## 18. Test and acceptance checklist

### Contract and API

- Notes, generic links, and all six platforms pass the same saved-item validator.
- No provider-specific field is required by an API route or shared renderer.
- User annotation/tags survive processor and media updates.
- Missing optional values remain absent instead of becoming zero or empty provider objects.
- CRUD, ordering, timestamps, errors, and state transitions work.
- Replaying one `Idempotency-Key` creates exactly one row.
- Authentication failures and database errors do not leak secrets.
- Transcription remains limited, authenticated, and rate-limited.

### Mobile

- Existing AsyncStorage notes and queued actions upgrade without data loss.
- Offline actions appear immediately, survive restart, and sync in order.
- Lost create responses do not duplicate records.
- Create, annotate, tag, delete, refresh, and retry work.
- Every platform saves before enrichment and renders through shared canonical components.
- On-device transcription stays local; Groq uses the API.

### Historical data

- Source and target row counts and IDs reconcile.
- Every source row has a target outcome and validation result.
- Personal note text appears as `annotation`.
- Old social content, author, engagement, media, transcript, comments, and links render from canonical fields.
- Unknown or incomplete rows remain visible with structured issues.

### Media and security

- Ordered media remains ordered and video transcripts stay attached to their video.
- Images, avatars, covers, and thumbnails archive; videos and audio do not.
- Failed downloads never block item persistence or erase source URLs.
- Private/internal targets, malicious redirects, traversal, oversized bodies, and non-images are rejected.
- Backups and restores include matching database and media data.
- PostgreSQL, secrets, local media, and backups are neither public nor committed.

### Repository alignment

- Root and mobile checks pass.
- API tests, lint, typecheck, and formatting pass.
- Normal development and deployment docs contain only the API/PostgreSQL workflow.
- Remaining Supabase text is limited to clearly labeled migration or history references.

## 19. Decisions required before implementation

Carry forward and resolve these normalization decisions before adding constraints or final worker behavior:

1. Does saving the same platform item twice create independent saved items or update one?
2. Is media download part of `process_status: complete`, or a separate background state?
3. What are the maximum stored media, comments, and transcript sizes?
4. When an item is deleted, are unreferenced archived files deleted immediately, retained, or garbage-collected later?
5. Is engagement only the latest snapshot or historical snapshots?

One additional migration decision is needed:

6. How long should the read-only Supabase rollback window and API idempotency-key retention period be?

These decisions should be recorded in `docs/social-item-normalization-plan.md` where they affect the canonical contract, then reflected here where they affect transport, storage, or deployment.

## 20. Recommended implementation defaults

- Node.js 22 LTS.
- Fastify native JSON Schema validation.
- The small `postgres` driver with explicit SQL and a checked-in migration runner.
- Built-in Fastify logging with header redaction.
- `@fastify/multipart` and `@fastify/rate-limit`.
- Node's built-in test runner unless a missing capability justifies another framework.
- PostgreSQL-backed idempotency and media jobs with one in-process worker loop.
- A host bind mount for media and persistent Docker storage for PostgreSQL.
- One manually provisioned bearer token stored in Expo SecureStore.

This keeps the backend minimal while giving the whole system one normalized model, preserving historical and offline data, preventing duplicate retries, protecting the public endpoint, and making media durable.
