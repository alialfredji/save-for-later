# Social Link Extractor — implementation plan

Status: proposed; implementation not started. Working name: **Link Extractor**. Intended as a separate repository. See [analysis](analysis.md) for source evidence and limits, [summary](summary.md) for the short version, and [design](design.md) for the UI specification.

## Product contract

Paste one link → Generate → inspect the available content → copy text or download assets.

Support the eight currently registered social platforms plus generic public web extraction. Retrieve the fullest public result the adapter can obtain. Always show missing, limited, failed and unsupported capabilities explicitly. Private, deleted, paywalled, expired or blocked content may remain unavailable.

The first complete version includes:

- Original caption/body, title, author, source link, timestamps, available stats and structured metadata.
- Images, carousel/document slides, video, and exposed audio/document assets, each tied to its original source and order. Avatars, posters and quoted/comment media have separate roles.
- Existing captions first, then server speech transcription for accessible audio when configured. Per-video transcript, language, source and real timestamp segments when available.
- Retrieved comments/replies with authors, hierarchy where known, captured/reported counts and honest coverage. No invented “all comments” promise.
- Copy per text section/comment/transcript/metadata field; copy all text; download text/Markdown/JSON; individual asset downloads; all images ZIP; selected-assets ZIP; full result ZIP.
- On-screen progress, cancellation, targeted retries, a clear expiry time, and a way to clear the temporary result.
- Automatically saved links and the latest safe text/metadata snapshot in this browser, with Open original, reopen, Regenerate and Remove actions.
- Inline video/audio playback, an individual Download action on every retrievable media item, and selectable/copyable text throughout.

One input, one active result, a compact Recent list. Collections, feeds, tagging, account syncing, scheduling, multiple-link batches, extension integration and a public scraping API are outside the first version. Browser-saved links are part of the first version; they replace the earlier plan's exclusion of history.

## Recommended stack and deployment

| Choice | Decision and reason |
| --- | --- |
| UI | React + TypeScript + Vite. Most of the screen is form/result/job state, so a small SPA fits. |
| Components | shadcn/ui with Tailwind and Lucide icons; only the controls actually used. Compact dark Linear-inspired styling, without adding dashboard navigation. |
| API | Fastify + TypeScript, reusing the source project's conventions and Zod validation. |
| Extraction | Adapter modules copied with attribution/provenance into the new repo; initial `.mjs` reuse is acceptable. Convert incrementally rather than rewriting all parsers first. |
| Video/audio | `yt-dlp` plus FFmpeg, pinned/tested in the deployment image. Direct verified downloads first when available; resolver fallback for supported page links. |
| ASR | Reuse the Groq Whisper HTTP integration initially, with a server-only key and bounded audio jobs. Add a local engine only if the user later needs it. Key availability and provider limits must be verified at implementation. |
| Browser storage | IndexedDB for saved link records and bounded text/metadata snapshots; no media binaries or credentials. Small local history module, no synchronization service. |
| Temporary server storage | Private per-job directory with `result.json`, downloaded assets and job state; atomic writes. One small in-process scheduler. No server database or Redis initially. |
| Hosting | One Compose app on the server serving the frontend and API under one origin, behind the existing Caddy/Tunnel setup. GitHub stores source and CI. |
| Access | Personal access boundary through the existing server access mechanism, with backend enforcement. If an app login is needed, use a secure HttpOnly session cookie. Never ship the existing API token in the JS bundle. |

GitHub Pages alone is insufficient for the server workload. Pages plus an API on the server is possible, but adds cross-origin authentication/CORS and download complexity. One origin on the server is the simpler first deployment. Astro can work, but adds little value for this interactive utility; Next.js is also unnecessary unless a later product requirement needs it.

## Proposed code shape

```text
social-link-extractor/
  package.json            # one dependency manifest and root commands
  package-lock.json       # one lockfile
  vite.config.ts          # web root; /api proxy in development
  tsconfig.json
  tsconfig.server.json
  .env.example            # variable names and safe defaults
  .gitignore
  README.md               # setup, commands, architecture
  web/index.html
  web/src/
    main.tsx
    App.tsx
    styles.css            # shadcn tokens + minimal layout
    components/
      ui/                 # actual shadcn components added by CLI
      LinkForm.tsx
      RecentLinks.tsx
      ResultView.tsx
      MediaItem.tsx
      TextSection.tsx
    lib/
      api.ts
      history.ts          # IndexedDB persistence and migrations
      clipboard.ts
  server/src/
    app.ts                # Fastify routes + production static web hosting
    main.ts               # listen, shutdown and job recovery
    extract/              # registry, checked transport, eight adapters, web fallback
    normalize.ts
    media.ts              # resolve, download, inspect, stream
    transcribe.ts         # captions, audio preparation, ASR
    jobs.ts               # small queue, abort/retry, expiry
    exports.ts            # text, metadata, manifest, streamed ZIP
  shared/
    result.ts             # serializable extraction schema and types
    saved-link.ts         # versioned browser record schema
  tests/                  # extraction, history, exports, route and UI checks
    fixtures/
  docs/deployment.md      # server setup, verification, update and rollback
  deploy/compose.yml
  Dockerfile
  .github/workflows/check.yml
```

React and Fastify are one project in one repository, with one root package.json and lockfile. No workspaces, separate published packages or monorepo orchestrator initially. `shared/` contains browser-safe types/schema only; the client must never import server modules or environment loading.

Development runs Vite and Fastify together through `npm run dev`; Vite proxies `/api` to Fastify. Production builds the web assets and server separately, then Fastify serves both `/api/*` and the built React app from one port. API/download routes are registered before the SPA fallback; unknown API routes return JSON 404, never index.html. Root scripts planned: `dev`, `build`, `start`, `lint`, `typecheck`, `test`, `check`. See [deployment instructions](deployment.md) for the concrete delivery contract.

Copy the small reusable modules with a source map listing original file and audited commit. Later fixes can be ported intentionally. Do not make the new app import from an absolute path inside Save for Later.

## Browser-saved links and regeneration

Use a small IndexedDB store rather than putting growing transcripts/comments into a synchronous localStorage JSON blob. [MDN describes IndexedDB as browser storage for structured records](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API/Basic_Terminology); the choice here keeps link/history writes asynchronous.

Each record contains a local ID, schema version, dedupe key, submitted/canonical URL, platform/item ID, title/author, first-saved time, last-opened time, last-successful capture time, safe result snapshot and optional latest job reference/expiry. No API keys, signed media URLs, access headers, raw provider HTML, media blobs or blob object URLs. A preview reference can expire; use the title/platform as its fallback. Mark snapshots that were intentionally bounded.

- **Save:** persist a valid submitted link immediately, then update its latest snapshot as usable content arrives. Failed attempts still leave a link to reopen/retry. Show Saved only after the browser write succeeds; a storage failure must not discard the currently displayed extraction.
- **Deduplicate:** prefer platform + object type + platform ID. Before resolution, use a carefully normalized URL. Preserve query parameters that identify content; strip only known tracking parameters. Merge share-link aliases only after identity is confirmed. Regeneration updates the same entry.
- **Reopen:** selecting a Recent row shows the saved snapshot immediately and its capture date. This does not start extraction/ASR. Open original is a separate external-link action. If the app is already loaded, saved text remains usable during a network outage; offline cold-start/PWA support is not promised.
- **Regenerate:** explicit action creates fresh work for the saved source. Keep the prior snapshot visible while loading, labelled with its original capture time. Keep the last good snapshot if the attempt fails; show the new failure separately. Never append duplicates or silently replace old rich content with an inaccessible/empty response. If the new usable result has fewer fields, show the latest capture honestly; do not blend old comments/media into a misleading fresh result.
- **Race safety:** tie updates to local record ID and request generation. An older response cannot overwrite a newer attempt or switch the currently selected row. Closing the page stops UI polling; reopening can check a still-live job without enqueuing it again.
- **Media expiry:** browser link/text records have no 24-hour expiry. Server files do. For missing/expired media, show Prepare again on that asset or Regenerate on the result. A broken playback request must lead to a retryable state, not an infinite loading spinner. A deleted/private source may no longer be recoverable.
- **Remove:** removes the browser record; offer Undo for a single removal. Do not immediately erase server files needed to make Undo useful; temporary server cleanup remains independent. Clear recent links is a separate explicit action. Removing history does not remove files already downloaded to the device.
- **Storage bounds:** propose 200 link records and a 20 MiB snapshot budget, configurable after real-size testing. Keep URL/title records when trimming least-recently-opened snapshots. At the link-count cap, ask the user to remove/export entries instead of silently dropping their saved links. Catch quota/transaction failures and offer link-list export and removal. Start with one versioned store and a tiny wrapper, not a general offline framework.
- **Portability:** a JSON Export links / Import links action in Recent transfers safe URLs and labels between devices. Validate imports, deduplicate and require a deliberate Generate to make network calls. It does not synchronize or import credentials/media.

History belongs to this browser/profile and site origin. It does not automatically appear on the phone, another browser or a new hostname. Browser clearing, private sessions and eviction can remove it; [MDN documents these storage limits](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria). Keep one stable HTTPS hostname and provide explicit export. UI needs only the short label “Saved in this browser” inside Recent, not a warning banner on every result.

## Processing flow

1. Validate HTTPS input, reject credentials/custom ports/private destinations, resolve allowed shortlinks with bounded redirects, retain submitted and resolved URLs.
2. Identify the platform and object type. Resolve a supported social link with its adapter; use web fallback for ordinary public pages. An unsupported social platform must not silently receive a “fully supported” badge.
3. Create a random job ID and return quickly. Parse text, metadata, media candidates, transcripts, comments and related content. Persist the first usable snapshot so media failures do not erase text.
4. Normalize to the shared schema. Preserve adapter capability states and provenance, even when a section is empty. Distinguish original content from previews, quoted posts and comments.
5. Show the result progressively. Retrieve previews through the backend. Materialize originals on demand, except when a transcript job needs a video/audio source.
6. Prefer source captions. If absent and audio is accessible, prepare bounded audio with FFmpeg and run configured ASR; expose this stage separately. A missing transcript must not block image or caption download.
7. Copy text locally from the result. Download single media via authenticated same-origin attachment endpoints. Build ZIPs on the server; never hold an entire video/archive in the phone's JS heap.
8. Persist the safe link/snapshot in the browser. Expire server jobs/assets on a proposed 24-hour TTL with disk quotas and bounded concurrency; keep the browser record. Restart marks interrupted jobs retryable and serves completed artifacts until expiry. Exported files remain the durable media copy.

Proposed initial controls: one expensive media/ASR job at a time, bounded small metadata concurrency, explicit byte/duration/download limits, one refresh attempt for expired signed media, limited retries with backoff only for transient failures. Limits are configuration and surfaced in results; exact numbers depend on the server capacity and provider constraints.

## Shared result model

Define one Zod-backed `ExtractionResult` and derive the UI types from it:

| Field | Required behavior |
| --- | --- |
| `id`, `schemaVersion`, `capturedAt`, `expiresAt` | Stable versioned snapshot identity and lifetime. |
| `source` | Submitted/canonical URL, platform, object type and provider item ID. |
| `content` | Original title/body/description, author and timestamps; preserve meaningful line breaks. |
| `media[]` | Stable ID, kind, role, position, origin item ID, MIME, dimensions/duration, optional byte size, preview ID, downloadable state and safe server asset reference. |
| `transcripts[]` | Media ID, status, text, language, caption/ASR source, optional engine/version and genuine timed segments. |
| `comments` | Section state, captured count, optional reported count, truncation/coverage reason; item IDs, parent IDs, original text, author, date and media. Preserve target vs context relationships. |
| `relatedItems[]`, `links[]`, `chapters[]`, `documentPages[]` | Preserve valuable information currently produced by adapters. Do not attach linked-video captions to a community post. |
| `metadata` | Available statistics and safe public fields with capture time; missing values remain unknown, not zero. |
| `capabilities`, `issues[]` | Per-feature availability, safe reason code/message and retryability. |

Section state: `pending | complete | partial | unavailable | unsupported | not_applicable | failed`. Job state additionally includes `running | cancelled | expired`. Completion describes the extraction attempt; it does not assert exhaustive source coverage. Downloads and transcripts have independent states. Source-supplied information and ASR-generated text remain distinguishable.

The internal resolver may retain signed URLs temporarily. The browser and ordinary export receive stable source attribution and server asset IDs, not credentials or unnecessary signed-query values. An optional sanitized raw JSON export is separate from normalized metadata and excluded from the default package.

## Minimal API

| Route | Purpose |
| --- | --- |
| `GET /api/capabilities` | Registered adapters, configured features and limits; generated from the same registry used for dispatch. |
| `POST /api/extractions` | `{ url, refresh?: boolean }` plus idempotency key → 202 with job ID. Normal repeated submission can reuse a live job; Regenerate sets refresh and a new attempt key. Duplicate clicks/retries of the same attempt must not enqueue twice. |
| `GET /api/extractions/:id` | Result plus per-stage status; poll while work remains. |
| `POST /api/extractions/:id/cancel` | Abort active downloads/processes/ASR preparation. |
| `POST /api/extractions/:id/retry` | Retry a named failed section or asset without deleting successful content. |
| `POST /api/extractions/:id/assets/:assetId/prepare` | Resolve/download an asset; reuse existing successful file. |
| `GET /api/extractions/:id/assets/:assetId` | Authorized preview/attachment with MIME, stable filename and range support. |
| `POST /api/extractions/:id/exports` | Start an export for a fixed selection; return export job status reference. |
| `GET /api/extractions/:id/exports/:exportId` | Poll preparation or download the finished/streamable archive. |
| `DELETE /api/extractions/:id` | Cancel and remove this job's temporary files. |

Use ordinary fetch and polling first. No WebSocket, distributed task broker or server database until a demonstrated requirement justifies one. Polling stops on unmount, final state, cancellation or expiry. The browser history store needs no history API endpoint.

## Export rules

Individual actions: Open original (new tab), Copy source link, Copy title/author/caption/transcript/comment/metadata field, Download image/video/audio/document when available. All displayed text is selectable. Use copy controls per text block and per metadata value, not a toolbar on every sentence. Video/audio plays inline on demand through the same authorized asset pipeline used for downloads; no autoplay. Playback uses stream/range requests and `playsInline`, with preparation/cancel/retry and unsupported-codec fallbacks. Always offer plain-text copy when clipboard rich media is unsupported. “Save to Files” behavior on mobile is the baseline; browser code cannot promise direct save to the Photos library.

Place Open original, Regenerate, Download video, Download images, Download all and Copy all text together above the content. Desktop uses a compact sticky toolbar; phone uses a visible grid in document flow. Never hide the media download shortcuts in an overflow menu. Copy caption/transcript/comment and individual-image downloads use Lucide icon buttons with precise accessible names, tooltips and 44 px touch targets. Copying includes the full section even when collapsed; Copy changes briefly to Check with an announced success state.

`Download images` creates one ZIP of retrieved original images/document slides by default, with clear counts; thumbnails, avatars and comment/quote assets are opt-in. `Download video` downloads the active video directly, preparing it if required. `Download all` starts the full default ZIP immediately: captured text/metadata/comments/transcripts plus retrieved media. A separate adjacent Download options arrow opens optional customization; it does not block the default one-click download. `Download selected` respects exactly the checked media IDs. Hide inapplicable media actions and explain unavailable media locally. Each action has independent loading/error state; successful content remains usable.

```text
platform-itemid/
  content.txt
  content.md
  metadata.json
  comments.json
  comments.txt
  transcripts/video-01.txt
  transcripts/video-01.vtt    # only when real timing exists
  media/001-image.jpg
  media/002-video.mp4
  manifest.json
```

Add SRT alongside VTT when genuine timing exists. Never synthesize timestamps for a text-only result. Keep original verified media bytes unless a video needs container merging/remuxing; record transformations. Do not crop, upscale or rewrite source content implicitly.

The manifest records capture time, safe source URLs, asset order/type/size/checksum, successful files, unavailable items, failed downloads, transformations and export options. Failed items remain listed. UI reports a partial archive with a retry action rather than quietly presenting a complete download. Filenames are sanitized and generated locally; no provider-controlled paths, traversal or collisions. Comments/CSV can be a later optional format; JSON and readable text suffice initially.

## Safety and maintenance that belong in this tool

- Apply one checked transport to all outbound page/API/media/subtitle/manifest requests. Validate DNS and every redirect, reject private/loopback/link-local/metadata destinations, and pin validated addresses during each Node fetch.
- Run `yt-dlp`/FFmpeg without a shell; enforce allowed platform inputs, output directory, timeout and resource limits. Because nested downloader requests bypass Node checks, add container/process egress restrictions that prevent access to internal networks. Validate this boundary before exposing the service.
- Rate-limit extraction, downloads and ASR; bound simultaneous work, disk space, archive size and runtime; cancel child processes and clean temporary files on failure.
- Keep ASR/provider keys server-side. Do not forward user cookies or arbitrary request headers. Authenticate result/download/export access; unpredictable IDs alone are not authorization.
- Render source text as text. Sanitize any deliberately supported HTML; do not execute source scripts or render arbitrary SVG/HTML as a trusted asset.
- Keep the repo free of `.env`, downloaded content, raw account captures and credentials. Use redacted fixtures and an `.env.example` of variable names. Pin and periodically smoke-test scraper dependencies because provider markup changes.

## Ordered implementation milestones

Each task below is independently assignable after its dependencies. None is authorization to implement during this planning turn.

### Task 1 — Establish the extraction contract and fixtures

**Goal:** create the separate repo scaffold and shared result schema. **Inputs:** this plan and audited source modules. **Own:** `shared/result.ts`, source-provenance map and redacted fixtures. Capture per-platform expected fields, partial/unavailable states, mixed-media ordering and legacy state losses. **Done when:** fixtures validate, missing comments do not appear as zero/complete, and root/related transcripts retain correct ownership. No network or UI needed.

### Task 2 — Extract the public capture engine

**Depends on:** Task 1. **Own:** `server/src/extract`, `normalize.ts`. Copy the eight adapters, Reddit server client and web fallback; supply one checked transport and explicit capability registry. Retain useful nested content and report bounds. **Done when:** all platform fixture cases pass through one `extract(url)` entry point; Reddit is wired; unsafe shortlinks/redirects/subtitle URLs fail safely. Record live smoke-test outcomes separately.

### Task 3 — Build temporary jobs and media downloads

**Depends on:** Task 2. **Own:** `jobs.ts`, `media.ts`, file endpoints. Add per-job files, bounded scheduler, cancellation, expiry, direct media download and `yt-dlp`/FFmpeg fallback. Investigate Reddit/Substack public media resolution before declaring them downloadable. **Done when:** individual images/videos and mixed posts preserve order; expired URLs get one safe refresh; cancellation/restart/expiry are recoverable; byte limits and subprocess egress tests pass.

### Task 4 — Add browser-independent transcripts

**Depends on:** Task 3. **Own:** `transcribe.ts`, transcript result mapping. Preserve source captions first; run FFmpeg audio preparation and bounded Groq transcription only when needed/configured. Chunk long audio within confirmed provider limits; preserve real timing if returned. **Done when:** captioned video, missing captions, no audio, no speech, multi-video, oversized input, provider rejection and cancellation have honest independent outcomes. No native iPhone dependency remains.

### Task 5 — Add copy and complete exports

**Depends on:** Tasks 3–4. **Own:** `exports.ts` and archive tests. Implement readable text/Markdown, safe metadata/comments JSON, real timed subtitle exports, individual attachments, images ZIP, selected ZIP and full package with manifest. **Done when:** ZIP opens and passes integrity checks, checksums match media bytes, failures remain visible, sensitive data/path traversal cannot leak, and large files stream without client-side full buffering.

### Task 6 — Build the minimal responsive UI

**Depends on:** Task 1; integrate with Tasks 2–5. **Own:** `web/` and `shared/saved-link.ts`. Use actual shadcn components for the controls in the design spec. Implement the Recent list, versioned IndexedDB store, safe snapshot persistence, deduplication, explicit regeneration, inline playback, per-asset downloads and per-block text copying. **Done when:** keyboard/paste/Enter work; phone and desktop layouts fit; source opening and individual downloads are directly reachable; history survives reload; regeneration failure preserves the prior snapshot; stale responses cannot overwrite it; quota/private-mode failures leave current extraction usable; expired media can be prepared again; all controls have accessible names/focus/status feedback.

### Task 7 — Verify and deploy privately on the server

**Depends on:** Tasks 1–6. **Own:** Docker/Compose, CI and deployment notes. Run scoped server preflight; confirm hostname, access boundary, disk limits, pinned runtime/tools and ASR configuration. GitHub publication must exclude local fixtures/content/secrets. Deploy one origin through the installed server workflow, with image/config rollback point. **Done when:** health and protected public access are verified, every adapter has a recorded live success or explicit limitation, and a physical phone + desktop successfully copy text, download one image/video and open an all-images/full ZIP. Do not declare full platform parity from fixture tests alone.

## Acceptance matrix and decisions before implementation

Test every supported adapter with at least a text/image case and a video case where that platform exposes one. Add a carousel, mixed-media post, document, partial comment thread, shared reply, inaccessible link, signed-URL expiry, malformed URL, malicious redirect and interrupted large download. Validate extraction, media bytes, transcript source, comment coverage and exported package independently.

Default assumptions for review: one separate repository containing React and Fastify; personal use; same-origin host on the server; browser-saved links and safe text snapshots; temporary 24-hour server media storage; eight adapters plus web; source captions plus configured Groq ASR. Product name, hostname, final limits and ASR key/provider preference can be chosen during implementation. None blocks reviewing this plan.

Unresolved engineering spikes: reliable public Reddit video/gallery resolution; public Substack video/audio source resolution; broader comment pagination where source access permits; subprocess network restriction compatible with media CDNs; live performance and disk budget on the server. These are explicit work items, not hidden behind “any link”.
