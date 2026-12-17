# Server app and backend deployment plan

Status: planning only, 2026-09-12. No server changes have been made. The live
server inventory could not be checked from this computer: the `my-server` SSH alias
currently fails to resolve `mac-13`. Treat the hostname, shared PostgreSQL
version, available storage, route availability, and backup state below as
preflight checks, not verified facts.

## Target architecture and scope

```text
Browser -> HTTPS -> Cloudflare Tunnel -> the server's Caddy -> static Expo web build
Browser -> HTTPS + bearer token -> Caddy -> Fastify API:3000
Mobile app (later) -> HTTPS + bearer token -> same API
ChatGPT/Claude (later) -> HTTPS + OAuth -> same API `/mcp`
Fastify API -> shared PostgreSQL (private network)
            -> persistent media directory
            -> Groq API (web dictation)
```

Deploy one API container, provision one database/role on the server's existing
PostgreSQL service, and publish a static Expo web export through Caddy. The API
process already runs the media download worker and idempotency cleanup; it needs
no separate worker, scheduler, web application server, Supabase runtime, or
public PostgreSQL service. The same Expo project will also produce native mobile
builds later. Groq is an external service: without its key, cloud transcription
returns 503 while notes and links continue to work. Enable it for initial web
dictation unless a separately verified browser speech path replaces it.

Proposed public hostnames: `later.zayl.dev` for the web app and
`later-api.zayl.dev` for the API. Confirm that neither Caddy nor a
specific DNS record already owns either hostname before applying routes. The
existing wildcard tunnel should require no per-app DNS or cloudflared change.
Keep the API hostname outside Cloudflare Access's interactive login flow because
the native app sends a bearer token, not an Access browser session. Protect
every `/v1` route with the application's bearer-token check; `/health` remains
public and contains no private data. This single shared token is suitable only
for the intended personal deployment. Multi-user use needs per-user identity,
authorization, and data ownership before launch.

The personal MCP endpoint is a later extension of this same API container and
hostname, described in [Personal MCP server plan](mcp-server-plan.md). The
server API is **not deployed yet**; the MCP work below is a future deployment
step, not a description of live infrastructure. Test MCP first on the laptop
through its existing temporary Cloudflare Tunnel. The laptop tunnel and the
server wildcard tunnel are distinct environments.

The initial web release should prioritize a usable desktop/browser workflow:
write and edit notes; record dictation and insert the transcript into a note;
paste any interesting HTTP(S) link, save it, and find it again; and browse, tag,
and delete saved items. A pasted link must be saved even when
preview or enrichment fails. Native share-sheet capture is not part of the web
launch. A future Chrome extension can feed the same API and item format, but is
separate work and is not required to deploy the web app.

## Repository work before deployment

1. Add a server-specific Compose file at repository root, separate from
   `api/docker-compose.yml`, which remains the local development stack. Give it
   a stable project name such as `save-for-later`. Build only `./api` from a
   pinned, reviewed Git commit. Run one `api` service as its existing non-root
   user with `restart: unless-stopped`, a read-only root filesystem, the existing
   `/tmp` tmpfs, bounded logs, and the existing `/health` container healthcheck.
   Record the resulting image ID and PostgreSQL 16 image digest for rollback.
2. Attach the API to external `personal-server-edge` and
   `personal-server-database`. The edge network lets Caddy reach port 3000 and
   lets the API download images and call Groq. The database network reaches the
   shared `postgres` service and has no external egress. Do **not** define a
   second PostgreSQL container or any host `ports` mapping for either service.
3. Mount a dedicated, persistent media directory at `/data/media`, outside the
   Git checkout, with write permission for the image's `app` user. Set
   `MEDIA_ROOT=/data/media`. Check owner, free space, disk growth, and a real
   write from the container. Media paths in PostgreSQL refer to this directory;
   losing it leaves archived image references broken.
4. Use the server-generated, mode-600 `secrets/apps/<app>.env` for
   `DATABASE_URL`, plus a different random production `API_TOKEN` of at least
   32 bytes. Add `GROQ_API_KEY` there only if cloud transcription is enabled.
   Keep secrets off Git, image layers, Compose literals, build logs, and mobile
   public environment variables. Verify the production connection URL uses the
   provisioned role/database and hostname `postgres`; do not reuse the local
   `POSTGRES_PASSWORD` interpolation. Keep `.env.example` values non-secret.
5. Address proxy-aware rate limiting before exposure. Fastify currently uses
   `@fastify/rate-limit` without a trusted-proxy setting; traffic through Caddy
   may appear to come from one proxy IP, making the 120/min global limit shared
   by all devices. Configure and test trusted proxy handling narrowly for the
   server proxy path, or deliberately document a low-traffic single-user limit.
   Do not trust arbitrary client-supplied forwarding headers. Check Caddy and
   Cloudflare request-body and timeout settings against the API's 25 MB audio
   upload and roughly 70-second request timeout.
6. Run repository validation on the exact release revision: API typecheck,
   tests, lint, build, Compose config validation, and a container smoke test.
   Review current production dependencies and scan the release tree/history for
   secrets. The repository's security audit records an old Groq-style key in
   reachable history; confirm it has been revoked or rotated before any new
   publication or distribution of that history.

## Expo web readiness and static deployment

The current project can export a static web bundle (`expo export --platform web`
completed locally), but that only proves bundling. Browser functionality still
needs implementation and real-browser testing before publication:

1. Add web-safe adapters for `expo-secure-store`, native speech recognition,
   audio recording/upload, `expo-file-system` transcription input, incoming
   shares, keyboard controls, and network/offline detection. Preserve the
   native implementations for iOS. Use browser microphone recording and send
   the audio to the existing authenticated `/v1/transcriptions` endpoint for
   the first web dictation path; require user microphone permission and show a
   clear unavailable state if permission or Groq is absent. Verify recording,
   transcript insertion, cancel, and retry in Chrome.
2. Add a browser-friendly note and URL input. The editor currently recognizes
   manual URLs for YouTube and six social platforms; an arbitrary pasted URL
   otherwise becomes a note. Detect any valid public HTTP(S) URL, save it as a
   link using the existing canonical API contract, and keep the source URL even
   when metadata retrieval fails. Do not depend on cross-origin page scraping
   from browser JavaScript; use the existing generic-link capture plan for
   optional server-side metadata. Keep handwritten notes and dictation text
   distinct from link capture.
3. Replace browser token persistence with an explicit web policy. Never put
   `API_TOKEN` or `GROQ_API_KEY` in `EXPO_PUBLIC_*`, `mobile/.env.local`, or the
   static bundle. For this personal first release, enter the API token in the
   web UI and hold it in memory for the tab session, requesting it again after
   reload. Consider Cloudflare Access on the web hostname as an additional
   private-site gate; it does not replace API authorization. Verify the local
   item/queue cache does not leak between browser profiles or shared computers,
   and provide a clear sign-out/clear-local-data action. Add a restrictive CSP
   and avoid third-party scripts that could read browser state.
4. Because web and API use separate hostnames, allow only
   `https://later.zayl.dev` in API CORS for browser requests,
   including `Authorization`, `Content-Type`, `Idempotency-Key`, the CRUD
   methods, and preflight `OPTIONS`. Keep CORS separate from bearer-token
   authorization. Verify unauthenticated and foreign-origin requests cannot
   read data. The native app continues to call the API directly.
5. Build the Expo web export from the reviewed release commit in a clean build
   environment with only the public production API URL. Remove stale local
   Groq/Supabase values before release, and inspect the generated bundle for
   credentials and development URLs. Publish `mobile/dist` with
   `serverctl publish-static ./mobile/dist later.zayl.dev`; this
   uses Caddy and requires no permanent Node process for the frontend. Keep
   the previous static release and route as rollback points. Verify HTTPS,
   asset paths, refresh/deep-link fallback if used, and cache headers so new
   builds do not leave users on stale JavaScript.

## Server preflight and first deployment

Use `scripts/serverctl.py` from the installed personal-server skill as the
portable control command. First restore SSH resolution/connectivity,
then run `where` and `status --json` once. Confirm both proposed hostnames are
unused, Caddy/tunnel/PostgreSQL are healthy, PostgreSQL is compatible with the
application's version 16 expectations, the edge/database networks exist, and
storage is sufficient. Confirm the platform's PostgreSQL backup job and a
restorable recent backup. Do not change existing routes or platform services as
part of ordinary app deployment.

1. Record the exact Git commit, current route state (normally no route),
   PostgreSQL image digest, and a recovery point. Ensure the checked-out server
   repository is clean. If the server cannot authenticate to GitHub, transfer the
   reviewed Git ref over SSH and fast-forward to that commit; do not copy an
   uncommitted working tree. Check out under `apps/save-for-later/`.
2. Run `serverctl provision-db save_for_later` once. Confirm it created a unique
   least-privilege role/database and server-side credential file without
   exposing the credential. Verify the app role can run the checked-in schema
   migration. Do not expose PostgreSQL on the Mac host or the internet.
3. Prepare and permission the persistent media directory and secret file. Run
   Compose validation, then `serverctl deploy-app save-for-later api` from the
   server checkout. The Dockerfile currently runs SQL migrations before starting
   the API. Confirm `schema_migrations` contains the expected files and that the
   API container is healthy; a successful container start alone is insufficient.
4. Add the Caddy route with `serverctl route-app
   later-api.zayl.dev <api-container-name>:3000`. The actual
   container name must match the Compose service and be reachable on
   `personal-server-edge`. Validate Caddy, then check the real public HTTPS URL
   and its certificate. No router port-forwarding or per-app tunnel change is
   needed under the documented platform topology.
5. In the release mobile build, set only
   `EXPO_PUBLIC_API_URL=https://later-api.zayl.dev` as a first-run
   default, or enter that URL in the app's connection settings. Enter the
   production bearer token on trusted devices; the app stores it with
   `expo-secure-store`. Never bundle that token. Confirm production builds do
   not default to local HTTP or a development token.

Publish and verify the static web app after the API is healthy and its CORS
allowlist is in place. The web app is the first client release; native mobile
distribution and its device checks can follow without changing the server
architecture. The static web release can be rolled back independently from the
API, while both clients continue to use the same PostgreSQL records and media.

## MCP deployment after the API rollout

Use [Personal MCP server plan](mcp-server-plan.md) for the tool definitions,
local development, client connection steps, and acceptance tests. Do not make
the first API/web deployment depend on MCP being ready. When MCP has passed
local tests through the laptop's bounded Cloudflare Tunnel, add it to the server as
an update to the **existing** Fastify API container:

1. Verify the API is already deployed and healthy, the actual public API
   hostname, database and media backups, and the release revision. The
   proposed URL is `https://later-api.zayl.dev/mcp`; confirm that
   hostname and route in the live inventory rather than assuming it exists.
2. Include the MCP route and its shared saved-item service in the reviewed API
   image. Keep PostgreSQL and media access inside that process; do not add a
   second MCP container, database, host port, or Caddy hostname. Ensure Caddy
   and Cloudflare pass Streamable HTTP requests/responses on `/mcp` without
   breaking connection lifetimes or body limits. Keep `/health` as the
   container healthcheck.
3. Configure an established OAuth 2.1-capable identity provider for this
   personal endpoint. Publish MCP protected-resource metadata and the issuer's
   discovery information over HTTPS. Validate token signature, issuer,
   audience/resource, expiry, and scopes on every `/mcp` request. Map only
   Ali's authorized identity to this personal data set. Keep OAuth provider
   secrets and identifiers in server-side secret storage; never use the mobile
   `API_TOKEN` as a ChatGPT/Claude connector credential. Cloudflare Tunnel
   provides transport, not user authorization. Avoid an interactive
   Cloudflare Access gate on `/mcp` unless its flow has been verified with
   both clients.
4. Update proxy-aware rate limits and log redaction for `/mcp`. Log caller ID,
   tool name, duration, and status code without tokens, note text, raw
   extractions, or image bytes. Verify unauthorized requests cannot discover
   or invoke private tools. Check request-size limits for image upload and
   response-size limits for raw extraction.
5. Deploy the pinned API revision with the existing server Compose and Caddy
   route. Verify OAuth discovery, anonymous/invalid-token rejection, and a
   scoped read/write MCP round trip through the public hostname. Then connect
   private ChatGPT and Claude clients using the runbook in the MCP plan; no
   public plugin listing or store submission is needed for this personal use.
   Check text, image, tags, link, raw-extraction, and archive behavior against
   the same PostgreSQL items visible in the mobile app. Confirm no delete tool
   is advertised.
6. Record the prior API image and a paired database/media recovery point. If
   the MCP update fails, roll back the API image while preserving compatible
   schema changes; do not roll back the database blindly. Re-run API/mobile
   smoke checks after rollback.

MCP is ready on the server only when these checks pass through the verified public
URL and both remote clients can authenticate. This is a separate acceptance
gate from the first web/API deployment described above.

## Data migration and backup gate

Decide whether launch needs existing hosted Supabase data. For an empty launch,
apply the schema and test a new item. For existing data, follow
[Historical data migration](historical-data-migration.md): obtain a read-only
source URL, verify the expected single owner and source backup, run preflight and
dry-run, take a target recovery point, import, reconcile IDs/counts/tags, and
verify representative records in the mobile UI. Keep the legacy source read-only
for 30 days after verified cutover. Its deletion needs separate owner approval.

the server's documented daily PostgreSQL backup with 14-day local retention covers
the new database only after verifying the backup job includes it. It does **not**
cover the media directory, and local copies alone are not disaster recovery.
Before treating this deployment as durable, define a paired backup generation:
quiesce API writes and media downloads, dump the application database, snapshot
the media directory, record hashes plus PostgreSQL version/image digest, then
resume writes. Encrypt and copy each generation off-site with retention and a
failure alert. Restore both parts into an isolated environment, verify database
ownership and representative item/file counts, render archived media, and
record the restore date and elapsed recovery time. Repeat restore tests after
backup changes and before retiring Supabase. Set a disk-space alert for media,
PostgreSQL, and backup storage.

## Future updates: database, API, and Expo web

After the first release, use one reviewed Git commit as the release ID. Record
the current commit, API image ID, applied migration filenames, web build, and
route before changing anything. Run the relevant tests on that exact commit,
then update only the affected component. Keep the previous API image and a copy
of the previous `mobile/dist` available until the new release passes checks.
Use `scripts/serverctl.py` from the installed personal-server skill for
the server commands below; it selects local or SSH execution automatically.
The ordinary validation commands, run from the repository root, are:

```bash
npm --prefix api run typecheck
npm --prefix api test
npm --prefix api run lint
npm --prefix api run build
npm --prefix mobile run check
```

Run the API commands for an API/database release and the mobile command for a
web release; run both for a combined release. Use the production Compose file's
`config` validation before an API deploy. The `mobile` check covers lint and
formatting; export and browser tests are separate release checks below.

### Database schema or data change

1. Add a new, numbered `api/migrations/NNN_description.sql` file. Never edit a
   migration already recorded in `schema_migrations`, and never apply an
   undocumented manual production SQL change. The current runner applies each
   pending file once, in filename order, in its own transaction before the API
   starts. Test the migration and new API together against a disposable copy of
   production-shaped data; check both the intended result and existing notes,
   links, tags, media jobs, and idempotency behavior.
2. Prefer an expand/contract sequence for changes used by live clients: first
   add compatible columns/tables and API support, then backfill/verify, and
   remove old fields only in a later release after all clients have moved.
   Avoid destructive or long-running backfills inside the API startup migration.
   Operations that cannot run in a transaction (for example, concurrent index
   creation) need a separate reviewed, one-off procedure; the current runner
   cannot execute them as written. Decide whether writes must be paused.
3. Before a risky or irreversible migration, verify the latest database backup
   and take a paired database/media recovery point, with an isolated restore
   check appropriate to the change. Then deploy the pinned API revision with
   `serverctl deploy-app save-for-later api`. The API image runs pending SQL
   migrations at startup. Confirm the expected filename appears in
   `schema_migrations`, compare pre/post schema and relevant row counts, and
   exercise a real read and write through HTTPS. Run `serverctl backup` after a
   successful stateful change, pair it with a media snapshot as described above,
   and confirm the new database is included. Use `serverctl verify-backup` after
   backup-system changes or when the migration's risk calls for a restore test.
4. If the migration fails, stop the rollout and leave or restore the old API.
   If the schema is backward-compatible, fix forward with a new migration.
   Never assume switching images reverses SQL. For an incompatible or corrupting
   change, stop writers and use the verified paired database/media restore plan,
   accounting for any writes since the recovery point before reopening traffic.

### API code or configuration change

1. Run API typecheck, tests, lint, build, and Compose validation on the release
   commit. Review new environment variables and add any secret directly to the
   mode-600 server-side app env file. Ensure old and new API versions can read
   the current schema if a migration is included. For a code-only update, no
   full database restore drill is needed; confirm normal backup coverage.
2. Push the reviewed commit and fast-forward the clean server checkout under
   `apps/save-for-later/` to that exact commit. If the server lacks GitHub access,
   transfer the Git ref over SSH as in the initial deployment procedure. Record
   the old commit and image, then run `serverctl deploy-app save-for-later api`.
   This rebuilds/restarts only the named API service, not Caddy, PostgreSQL, or
   the web site. Change the Caddy route only if the API hostname/target changes.
3. Check container health, public `/health`, an authenticated database-backed
   `/v1/saved-items` read and write, an unauthorized 401, media retrieval, and
   any changed endpoint (including `/mcp` when that future feature exists).
   If the checks fail, redeploy the previous compatible commit/image and verify
   it publicly. Keep the previous route active until the new service passes.

### Expo web-only change

1. Run the mobile/web lint and tests, export the exact release commit in a
   clean environment with only public production configuration, and test the
   generated `mobile/dist` locally in Chrome. Inspect the bundle for secrets,
   localhost URLs, and stale API origins. Confirm dictation, notes, pasted
   links, and authenticated calls still work with the currently deployed API.
2. Save the previous static build under ignored
   `backups/web-releases/<previous-commit>/dist` as a rollback artifact, then run
   `serverctl publish-static ./mobile/dist later.zayl.dev` from the
   working computer. The command uploads the static files, validates/reloads
   the Caddy route, and checks public HTTPS. Verify the new asset version,
   browser refresh, one authenticated save/read, and cache behavior. Do not
   restart the API or PostgreSQL for a web-only release.
3. If the web release fails, rerun `publish-static` with the previous saved
   build and repeat the public browser checks. Keep the API unchanged.

For a release touching all three layers, deploy compatible database/API changes
first, verify the public API, then publish the web build and verify the complete
browser flow. Record the deployed commit and results for each layer. After this
manual path succeeds once, a small repository-owned release script may wrap the
checks and the `api`, `web`, or `all` command sequences; it must stop on failure,
show the exact revision being deployed, and leave risky migrations and restores
as explicit reviewed operations. This keeps ordinary web and API updates short
without hiding database risk.

## Release acceptance and operations

- Public `GET /health` returns `200 {"status":"ok"}` over HTTPS. This is
  liveness only; separately confirm an authenticated database-backed
  `GET /v1/saved-items` succeeds, and a wrong/missing token returns 401.
- In Chrome on the public web hostname, enter the token, write and edit a note,
  dictate a short note through Groq, save a generic pasted link and a supported
  social link, refresh the page, and confirm items persisted in PostgreSQL.
  Check unauthorized/expired-token behavior, microphone denial, a failed link
  preview, an offline save and later sync, and authenticated archived images.
  Test the responsive layout and keyboard interaction before calling the web
  release usable. Confirm the worker persists media after API/container restart.
- When distributing the native app, repeat the core flow on a real phone away
  from the LAN, including offline queue recovery and authenticated media. The
  phone acceptance check is a gate for the mobile release, not the initial web
  release.
- Confirm only the intended web and API hostnames are public, PostgreSQL has no host/public port,
  API/media writes work under the non-root user, logs omit tokens and private
  content, health and DB queries work, rate limits behave through Caddy, and
  storage/backups have alerts. Keep the Caddy route and Compose logs available
  for diagnosis without logging authorization headers.
- For later releases, follow [Future updates: database, API, and Expo web](#future-updates-database-api-and-expo-web).
  Never use `docker compose down -v` or drop the database as a rollback shortcut.

The initial web rollout is ready only when SSH/live topology checks,
exact-release API and web tests, public HTTPS, authenticated browser workflows,
and a paired off-site backup plus isolated restore test all pass. The current
SSH resolution failure prevents confirming live platform state, but does not
block preparing the repository work. The Chrome extension remains a later,
separate release.
