# API migration merge and post-merge plan

Date: 2026-09-12

Target: merge `feat/api-migration` into `main`

## Current state

- `main` and `feat/api-migration` are both clean.
- `main` has one commit that is not in the feature branch. The feature branch has
  two commits that are not in `main`.
- The API and PostgreSQL Compose services are healthy.
- Media persistence is configured as a host bind mount:
  `api/media` on the host maps to `/data/media` in the API container.
- The database contains 10 saved items, 8 items with media, and 21 failed media
  download jobs. No media file has been archived and no `storagePath` has been
  populated.
- The primary media failure is known: Undici calls the custom DNS lookup with
  `all: true`, but the downloader returns the legacy single-address callback
  shape. Every download therefore fails with `ERR_INVALID_IP_ADDRESS`.
- Two media entries use `type: "thumbnail"` with their URL in `sourceUrl`. The
  current candidate collector does not enqueue those entries.
- The currently running Expo command points at the `main` worktree, where the
  mobile app still uses Supabase. The API-backed mobile code is in the feature
  worktree and will not become the normal development build until after merge.
- There is no checked-in CI workflow, so the merge gate currently depends on
  explicit local verification.

## Merge policy

Do not merge the feature branch while the media downloader is known to reject
all downloads. Complete the pre-merge blockers below in the feature worktree,
validate the reconciled branch, and only then move `main` forward.

Production deployment, historical data import, and Supabase retirement are not
part of the Git merge itself. They are separate post-merge operations with
their own backup and rollback gates.

## Phase 1: reconcile the feature branch with current main

Work in `/Users/alialfredji/dev/vibe-code/2026-mobile-api-migration`.

1. Fetch the latest remote refs and confirm both worktrees remain clean.
2. Merge `main` into `feat/api-migration`. Prefer a merge over rebasing because
   the feature already has a dedicated worktree and this avoids rewriting its
   history.
3. Resolve conflicts in the feature worktree only.
4. Re-run the focused mobile tests around any file touched by conflict
   resolution before making media-specific changes.

Gate: `feat/api-migration` contains the current `main` commit and has no
unresolved conflict or unrelated working-tree change.

## Phase 2: fix the pre-merge media blockers

### 2.1 Correct the pinned DNS lookup contract

Update `api/src/media/download.ts` so the custom lookup callback honors the
shape requested by Undici:

- when lookup options request all addresses, return an array of validated
  `{ address, family }` records;
- otherwise return one validated address and its family;
- never fall back to a second, unvalidated DNS resolution;
- retain the existing public-address validation on every redirect target;
- prefer reachable IPv4 without weakening the SSRF protections, while handling
  IPv6 correctly when it is available.

Keep this logic in a small helper so its callback behavior can be unit tested
without live DNS or external network access.

Add regression tests for:

- `all: true` returning the array shape Undici expects;
- single-address lookup returning the legacy scalar shape;
- mixed IPv4/IPv6 results preserving address families;
- rejected private, loopback, link-local, and credential-bearing URLs;
- redirects being revalidated before the next request.

### 2.2 Archive canonical thumbnail entries

Update `api/src/media/candidates.ts` so an entry with
`type: "thumbnail"` and a `sourceUrl` is enqueued as a thumbnail candidate and
writes its result to that entry's `storagePath`. Preserve the existing behavior
for image media, video/audio thumbnail URLs, and author avatars.

Add tests proving that:

- image `sourceUrl` becomes an image job;
- thumbnail `sourceUrl` becomes a thumbnail job;
- video/audio `sourceUrl` is not downloaded;
- `thumbnailSourceUrl` becomes a thumbnail job;
- populated storage paths are not re-enqueued;
- repeated enqueue calls remain idempotent.

### 2.3 Improve safe failure diagnostics

Preserve a safe low-level cause code for network failures, such as
`ERR_INVALID_IP_ADDRESS`, `ENETUNREACH`, or `ETIMEDOUT`, without storing or
logging complete signed media URLs, query strings, authorization headers, or
tokens. Continue exposing stable public error codes such as
`MEDIA_DOWNLOAD_UNAVAILABLE`.

The extraction `processStatus` and media job state are intentionally separate.
Do not overload extraction status with archive state during this merge. Instead,
make the operational media-job query and failure interpretation explicit in the
runbook.

### 2.4 Add the regression that the earlier suite missed

The existing tests cover URL validation but do not exercise the lookup callback
shape used by the installed Undici version. Add a regression test that fails
with the current implementation and passes with the corrected implementation.

Gate: the downloader can fetch a real HTTPS image from inside the API container,
store it below `/data/media/sha256`, and return a relative checksum-based path.

## Phase 3: pre-merge validation

Run all checks from the feature worktree after the fixes and the merge from
`main` are present:

```bash
npm run check
npm run lint
npm run format:check
npm --prefix api run test:migration-fixtures
npm --prefix api run build
git diff --check
```

Then perform a clean Compose smoke test:

1. Rebuild and restart API plus PostgreSQL with `npm run db:up`.
2. Apply migrations with `npm run db:migrate`.
3. Confirm both containers are healthy and `/health` returns 200.
4. Create a disposable saved item containing a controlled public HTTPS image.
5. Confirm its job is removed after success, `storagePath` is populated, and a
   file exists below `api/media/sha256`.
6. Fetch the archived file through `/v1/files/<storagePath>` with the bearer
   token and confirm it returns 200 and the expected image MIME type.
7. Confirm the same request without authentication returns 401 and traversal
   attempts remain rejected.
8. Restart the Compose stack and confirm the database row and media file both
   persist.
9. Open the feature build on a physical device, save one image-bearing link,
   wait for synchronization, and confirm the UI switches to the authenticated
   archived file while retaining the remote URL as fallback.
10. Disable access to the original remote URL or substitute an invalid fallback
    in a disposable record and confirm the archived image still renders.

Before merging, also run:

- a tracked-file secret scan;
- a production API dependency audit;
- an Expo dependency compatibility check;
- a review of the complete `main...feat/api-migration` diff;
- a check that `.env`, database dumps, `api/media`, and PostgreSQL data are not
  tracked.

Gate: all deterministic checks pass, the live media smoke test succeeds, both
worktrees are clean, and the feature branch contains current `main`.

## Phase 4: merge into main

1. Record the pre-merge `main` commit for rollback.
2. In `/Users/alialfredji/dev/vibe-code/2026-mobile-application`, merge with:

   ```bash
   git merge --ff-only feat/api-migration
   ```

   This should succeed because Phase 1 merged current `main` into the feature
   branch. Stop if it does not; do not force the merge.
3. Run `npm run check`, `npm run lint`, `npm run format:check`, and
   `git diff --check` once more from `main`.
4. Start Compose from `main`, apply migrations, and repeat the health and one-
   image archive smoke test.
5. Push `main` only after the post-merge local verification succeeds.
6. Tag or otherwise record the verified merge commit used for deployment.

Merge acceptance criteria:

- `main` contains the Fastify/PostgreSQL/mobile migration and the media fixes;
- no active mobile runtime import depends on Supabase;
- a newly saved image produces a file and a database `storagePath`;
- authenticated archived-image rendering works on a physical device;
- Docker restarts preserve PostgreSQL and media data;
- no secret or generated media file is tracked.

## Phase 5: immediate post-merge local cleanup

1. Stop the Expo/Metro process running from the old main code, reinstall only if
   lockfiles require it, and start the mobile app from the newly merged `main`.
2. Rebuild the native development client because the migration changes native
   configuration and SecureStore usage.
3. Configure the API URL and token through the app's secure settings. Do not
   bundle the API token in the mobile environment or commit it.
4. Confirm offline creation, queue recovery, retry, update, deletion, and app
   relaunch behavior against the merged API.
5. Remove the feature worktree and branch only after `main` is pushed and the
   merged checkout has passed the device smoke test.

## Phase 6: repair existing local media jobs

Take a local database dump before changing job state. The database dump and
`api/media` directory must be treated as one backup generation.

After deploying the fixed API locally:

1. Requeue the 21 jobs currently in `failed` state by resetting them to
   `pending`, clearing `last_error`, resetting attempts, and setting
   `next_attempt_at` to the current time.
2. Enqueue the two previously skipped canonical thumbnail entries.
3. Let the worker process the queue; do not delete failed records manually.
4. Monitor counts by status and safe failure code until there are no pending or
   downloading jobs.
5. Confirm all expected payload fields now contain `storagePath` or
   `thumbnailStoragePath` and the corresponding files exist.
6. Investigate any remaining provider-specific failures individually. Expired
   signed URLs may require refreshing the saved item's enrichment payload before
   retrying.
7. Confirm the media directory contains no abandoned temporary files.

Repair acceptance criteria:

- all reachable existing image and thumbnail candidates are archived;
- remaining failures, if any, have a specific understood reason;
- database paths resolve only to files beneath `MEDIA_ROOT`;
- authenticated file delivery succeeds for a sample from each provider;
- the database backup and media copy can be restored together.

## Phase 7: production deployment after merge

Do not reuse local secrets or the local database in production.

1. Provision the production host, HTTPS reverse proxy, PostgreSQL storage, and a
   persistent host directory for `MEDIA_ROOT`.
2. Bind PostgreSQL privately. Expose the API only through HTTPS and restrict any
   direct port exposure with the host firewall.
3. Generate a new production API token and install it directly on the server.
   Enter it only on trusted devices through secure settings.
4. Pin and record the PostgreSQL image version/digest used by the deployment.
5. Configure scheduled, encrypted backups that capture a PostgreSQL dump and
   media directory as the same generation.
6. Deploy the verified `main` commit, run migrations, and complete health,
   authenticated CRUD, transcription, and media archive smoke tests.
7. Verify log rotation, disk alerts, backup retention, and a real restore into a
   disposable environment.
8. Add a lightweight CI workflow for `check`, `lint`, formatting, migration
   fixtures, build, and secret scanning so later changes cannot bypass the local
   merge gate.

Production acceptance criteria:

- the API is reachable only through the intended HTTPS endpoint;
- PostgreSQL is not publicly reachable;
- newly saved media survives API/container replacement;
- backups and restore have been tested, not only configured;
- monitoring distinguishes extraction failures from media archive failures;
- no production secret exists in Git, Docker image layers, or the mobile bundle.

## Phase 8: historical data migration and Supabase retirement

Follow `docs/historical-data-migration.md`; do not improvise the import.

1. Create and verify a source backup before reading hosted Supabase data.
2. Configure a read-only source connection and the expected source user ID.
3. Run preflight and dry-run transformation checks.
4. Execute the import into the production PostgreSQL database.
5. Reconcile row counts, stable identifiers, canonical payloads, and sampled
   records before accepting the import.
6. Enqueue media archiving for imported records and monitor it separately from
   row migration.
7. Back up the imported database and media directory, then perform a real
   restore test.
8. Keep Supabase read-only for 30 days as the rollback source.
9. Retire or delete Supabase only after the observation period, successful
   restore verification, and explicit owner approval.

## Rollback plan

### Before production data migration

- Move application deployment back to the recorded pre-merge commit.
- Keep the additive PostgreSQL schema and media directory intact for diagnosis;
  do not destructively roll them back merely to revert application code.
- Restore the pre-change database/media backup only when data repair requires
  it and only as one matched generation.

### During or after historical import

- Stop writes to the new API before reconciliation or restore.
- Preserve the failed target database and media directory for analysis.
- Restore the last verified matched database/media backup.
- Return clients to the read-only legacy source only through an explicit cutover
  decision; do not silently split writes between systems.

## Final definition of done

The migration is complete only when:

- `feat/api-migration` has been merged and pushed through verified `main`;
- the merged mobile app uses the Fastify API on simulator and physical device;
- new and repaired image downloads populate durable checksum-based storage;
- archived files render through the authenticated endpoint after restart;
- all tests, lint, formatting, build, migration fixtures, audit, and secret
  checks pass;
- production database and media backups restore successfully;
- historical records are reconciled and their media archive state is known;
- Supabase has completed its 30-day read-only rollback window before retirement.
