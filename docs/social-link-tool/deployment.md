# Link Extractor — deployment instructions contract

Planning document for the future separate repository. The application, scripts and Compose file below are proposed deliverables; these commands are not runnable against Save for Later. No deployment or GitHub publication has been performed.

## One project, two development processes, one production service

Use one root package.json, lockfile and pinned Node version. `web/` contains the Vite React app; `server/` contains Fastify; `shared/` contains client-safe schemas. No workspaces or independently versioned packages are necessary.

Local development: Vite at localhost:5173 proxies `/api` to Fastify on localhost:3000. One `npm run dev` command starts both and stops both on exit. Browser URLs use `/api`, never a hardcoded remote host or embedded API token.

Production: a multi-stage image builds the client into `dist/web` and compiles the server into `dist/server` with matching shared-module paths. Fastify serves the built assets and API on one internal port. Hashed JS/CSS may be cached immutably; index.html is revalidated. Unknown API/media paths must not fall through to the SPA HTML. Browser history remains scoped to the stable production origin.

## Required root commands to implement

| Command | Contract |
| --- | --- |
| `npm ci` | Install from the committed lockfile using the repository's pinned supported Node release. |
| `npm run dev` | Start Vite and Fastify with same-origin API proxying. |
| `npm run check` | Lint, type-check and appropriate automated tests. |
| `npm run build` | Build both client and server; client build cannot import server secrets/modules. |
| `npm start` | Run the compiled Fastify server, serving the compiled React app. |

The README should make these the complete local happy path: install, copy `.env.example` to an untracked `.env`, configure optional ASR, run dev. Document the required `yt-dlp`/FFmpeg installation or provide the same image for local backend execution. Do not require a database.

## Environment and data

Proposed environment variables: `HOST`, `PORT`, `PUBLIC_ORIGIN`, `MEDIA_ROOT`, `JOB_TTL_HOURS`, `MAX_IMAGE_BYTES`, `MAX_VIDEO_BYTES`, `MAX_JOB_BYTES`, `MAX_CONCURRENT_MEDIA_JOBS`, optional `GROQ_API_KEY`, and names required by the chosen access mechanism. Values are validated at startup. No secret uses a `VITE_` prefix or enters web build arguments.

The container runs as an unprivileged user. Only `/data/jobs` is writable application storage. Jobs survive a process restart, recover as interrupted/retryable where necessary, and expire after the configured TTL. Bound disk use and clean expired files on startup and periodically. Temporary media does not need to become a permanent backup service.

Saved links live in the browser's IndexedDB, not this volume. Server backup cannot restore a cleared browser history. Include Export links / Import links; retain a stable origin across updates. Actual downloaded files live wherever the user saved them.

## mac13 first deployment

Follow the installed `mac13-personal-server` skill and its current server/workflow references at deployment time. Use its portable `mac13ctl.py` entrypoint rather than inventing another server stack.

1. Choose a stable hostname and app name; verify the route is unused. Inspect only relevant server status, free disk and network resources. Confirm the server checkout/image represents the reviewed commit.
2. Build and test the image with pinned `yt-dlp`, FFmpeg and Node. Verify their versions and a bounded real media job. Configure an egress policy that permits required external sources while denying private-network access from subprocess downloads.
3. Store secrets using the existing server secret mechanism with restrictive permissions. Choose the personal-access mechanism and verify enforcement at the app boundary, including downloads and range requests. Do not expose an unauthenticated extraction endpoint.
4. Define the app-owned Compose service with an internal port, restart policy, resource limits, healthcheck, jobs volume and required edge/egress networks. Do not publish the app port directly on the Mac host.
5. Run the workflow's validation and deploy-app operation. Route the chosen hostname through Caddy and the existing Cloudflare Tunnel. React and `/api` use the same hostname.
6. Verify `/api/health`, authenticated extraction, and denied unauthenticated access. On phone and desktop: paste a real link, copy text, play video, download a single image/video and open a ZIP.
7. Reload to prove browser history persistence. Regenerate one record without duplication; simulate expired media and unavailable source; verify the saved snapshot survives regeneration failure. Check the cleanup boundary separately from local history.

Example operation shapes, to be filled with the approved app name and hostname during implementation: `mac13ctl.py deploy-app <app-name> app` and `mac13ctl.py route-app <hostname> <service-name>:3000`. These are templates, not a claim that the app/route already exists.

## Updates and rollback

CI runs checks and builds from the same lockfile. Release images are tagged by commit. Before deploying an update, record the prior image digest and copy the current Compose/route configuration to the platform's rollback location. Keep server env files outside repository synchronization.

Browser schema migrations must preserve existing URL records and run transactionally. Increment record versions deliberately; do not clear IndexedDB on a release. Keep readers tolerant of additional fields where possible. A rollback must not try to open IndexedDB at a lower fixed database version or destroy a newer store; include backward-compatible opening/version handling in the release plan.

After deployment, verify health, one fresh extraction, playback/download and a pre-existing saved link. If validation fails, restore the recorded image/config and validate the previous service. The release handoff must contain the actual exact rollback command and image tag; a placeholder is insufficient for an implemented deployment.

## Repository exclusions

Ignore `.env*` except `.env.example`, job/media directories, credentials, personal browser exports, real account captures and build output. Use redacted fixtures. Commit README, deployment instructions, Dockerfile, Compose template, lockfile and CI. Source publication and running-service deployment are distinct steps.
