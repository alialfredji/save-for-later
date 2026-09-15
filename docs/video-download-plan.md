# On-demand video download plan

## Goal

Let a user download the video attached to a processed social note from the existing **Video** tab. The first request archives the video in backend media storage; later requests reuse that stored copy. Keep the feature deliberately narrow: one download action, no inline player, no video viewer, and no automatic download of every captured video.

## Implemented scope

The feature supports YouTube videos and Shorts, Instagram, TikTok, LinkedIn, Threads, and Twitter/X. Substack and Reddit are intentionally excluded. Each video in a multi-video post gets its own download action.

Extraction and durable storage run in the API container, not on the phone or browser. The server first tries a captured direct media URL. If that URL is absent or expired, it tries the saved original post URL with pinned `yt-dlp` and `ffmpeg` tools included in the production Docker image; when a platform requires a refreshed direct URL, the existing capture refresh supplies it for one retry. The client only starts the job, polls its status, and downloads the authenticated stored file when ready.

## Product behavior

1. Show a **Download video** action for each top-level `payload.media` entry with `type: "video"`. Existing YouTube notes receive a synthetic video entry backed by their original watch or Shorts URL.
2. If `storagePath` already exists, download the authenticated backend file immediately.
3. Otherwise, ask the API to archive that exact media entry. Show a small `Preparing video…` state and poll the archive status while the screen remains open.
4. If the stored social-platform media URL is missing or has expired, extract from the saved original post URL on the server. The existing capture refresh remains available as an additional retry path when an expiring direct URL can be refreshed.
5. When archiving completes, download the stored file automatically:
   - iOS/native: save it to Photos using the existing Expo file-system and media-library packages.
   - Web: fetch it with the bearer token and trigger a browser file download.
6. On failure, stop polling, show a concise error, and leave the button available for retry.
7. Keep the current poster link to the original post. Do not add playback or open the stored video in the app.

Use **Download video** as the single user-facing term. Video clipboard support is inconsistent, so a separate **Copy video** action is out of scope for this first version.

UI reference: [`docs/screenshots/video-download-mockup-current.png`](screenshots/video-download-mockup-current.png). This version follows the current dark, tabbed detail UI and bottom action bar. The mockup is directional; implementation should use the existing `NoteDetailScreen` components and design tokens rather than reproducing generated pixels.

Implemented web UI: [`docs/screenshots/video-download-implemented-web.png`](screenshots/video-download-implemented-web.png).

## Backend

### 1. Generalize durable media storage

Refactor `api/src/media/download.ts` just enough to share the existing network protections between images and videos:

- Reuse URL parsing, public-address validation, DNS pinning, redirect revalidation, timeouts, and safe error reporting.
- Add a video downloader that streams to a `MEDIA_ROOT/.tmp` file instead of buffering the whole video in memory.
- Enforce a separate configurable `MAX_VIDEO_BYTES` limit during streaming as well as from `Content-Length` when present.
- Accept only a small explicit set of signature-verified formats initially: MP4/M4V, QuickTime/MOV, and WebM. An `application/octet-stream` response is acceptable only when its bytes identify as an allowed video.
- Hash bytes while streaming and atomically move the result into the existing content-addressed layout: `sha256/<first-two>/<sha256>.<extension>`. This preserves deduplication and keeps images and videos under one simple storage convention.
- Delete temporary files on every failure path.

Add video MIME mappings to `api/src/routes/files.ts` so authenticated `GET /v1/files/*` responses return the correct content type. The client downloads with authentication, so a new public file route is not needed.

### 2. Reuse the existing media job table, but enqueue videos only on demand

Extend the media job role to include `video` and make `api/src/media/worker.ts` dispatch image jobs to the current image downloader and video jobs to the new streaming downloader.

Do **not** add videos to `collectMediaCandidates()`'s automatic scan. Images, thumbnails, and avatars should continue to archive during normal processing; videos should enter the same queue only through the user action.

Add a small service operation that:

- locks and loads the requested saved item;
- selects a top-level media entry by its stable media `id`;
- rejects missing entries and non-video entries, while allowing a supported saved platform post URL to act as the extraction source when no direct media URL exists;
- returns success immediately when `storagePath` is already present;
- otherwise inserts the existing idempotent media job for `media.<index>.storagePath` with role `video`.

The worker continues writing the final `storagePath` into the saved-item JSON payload. No new saved-item payload fields or migration are required.

### 3. Recover expired or missing source URLs

The canonical media contract stores each video's direct `sourceUrl` when the capture adapter exposes one, even though it may be temporary. The worker tries that URL first. If it is missing or fails, it invokes the server-side extractor with the saved post URL. The extractor:

- accepts only the hostname family matching the saved platform;
- reuses the API's public-address validation before invoking `yt-dlp`;
- enforces the configured maximum size and a five-minute process timeout;
- remuxes supported output to MP4 with `ffmpeg` when needed;
- passes the bytes through the same signature verification, hashing, and content-addressed storage used by direct downloads;
- returns stable, non-sensitive error codes rather than subprocess output.

If both the direct URL and extraction fail because the captured URL expired, the status asks the client to refresh the note once and retry. Do not repeatedly refresh or accept a client-provided remote URL.

### 4. Add two focused endpoints

- `POST /v1/saved-items/:id/media/:mediaId/download` — idempotently enqueue the selected video; return `200` when already stored or `202` when pending.
- `GET /v1/saved-items/:id/media/:mediaId/download` — return `pending`, `downloading`, `complete` with `storagePath`, or `failed` with a safe error code/message.

Both endpoints stay behind the API's existing authentication hook. They must derive the remote URL from the saved item rather than accept a URL in the request body, preventing the endpoint from becoming a general-purpose fetch proxy.

## Mobile and web client

### 1. Expose the selected video cleanly

Update `mobile/lib/note-detail-model.mjs` to return all top-level videos as `videos`, while preserving the existing `video`, `thumbnail`/poster, and transcript behavior for compatibility.

### 2. Add API helpers

Add small helpers in `mobile/lib/api.js` to start the archive and read its status. Keep polling orchestration in the screen: approximately once per second, cancelled on unmount or when the item changes, with a bounded overall wait and a retryable failure state.

When status returns `refresh_required`, reuse the existing note refresh/reprocessing operation, wait for the refreshed item, then call the archive endpoint one more time. Keep this as one user action and show `Refreshing video link…` while it runs.

### 3. Add platform-specific download helpers

Create `mobile/lib/note-video-actions.native.js` and `mobile/lib/note-video-actions.web.js`, mirroring the established image-action split:

- Always prefer `storagePath`; do not download the original remote URL locally after the archive request.
- Native: download the authenticated file to a uniquely named cache file, save it with `Asset.create`, then remove the cache file in `finally`.
- Web: fetch the authenticated file as a blob, create a temporary object URL, click an anchor with a stable filename such as `saved-video-<item-id>.<extension>`, and revoke the URL.
- Determine the extension from the stored path or verified response type, with `mp4` as the safe fallback.

### 4. Add the Video-tab action

In `mobile/components/NoteDetailScreen.js`, place the button near the poster and above the transcript. Reuse the screen's existing busy/error/feedback patterns, but keep video preparation state separate from image saving so labels remain accurate:

- `Download video`
- `Preparing video…`
- `Refreshing video link…`
- `Downloading…`
- `Video downloaded`

After the archive status becomes complete, refresh the in-memory item with the returned `storagePath` and invoke the platform download helper. Repeated taps must not create duplicate backend files or jobs.

## Configuration

Add `MAX_VIDEO_BYTES` to `api/src/config.ts` and `.env.example`. Use the current transcription ceiling of 1 GiB as the default so archive and transcription behavior do not disagree, while allowing deployments to lower it for disk control.

No new npm or mobile dependency is added. The final API Docker image installs pinned `yt-dlp==2026.8.19` plus `ffmpeg`; therefore deployment does not depend on software installed on a developer computer. The app continues using its existing Expo FileSystem and MediaLibrary packages.

## Tests

### API

- Extend `api/test/media.test.ts` for on-demand video selection, idempotent enqueueing, role-based worker dispatch, unsafe URL/redirect rejection, size enforcement with and without `Content-Length`, signature/type mismatch, atomic cleanup, and content-addressed deduplication.
- Extend `api/test/upload.test.ts` or add a focused file-route test proving stored video bytes are authenticated and served with the correct MIME type.
- Add route/integration coverage for missing item, missing media ID, non-video media, unavailable source URL, pending/downloading/failed status, already-stored success, and successful `storagePath` persistence.

### App

- Extend `mobile/lib/note-detail-model.test.mjs` to verify that a downloadable video is exposed without changing tabs or poster selection.
- Unit-test both video-action modules where practical: authenticated stored URL, filename/extension, successful save, failure propagation, and temporary-file/object-URL cleanup.
- Cover the screen flow at the handler level: existing stored video downloads immediately; an unstored video enqueues, polls, then downloads; unmount cancels polling; a failed job returns to a retryable button.

## Acceptance criteria

- A processed social note from YouTube/Shorts, Instagram, TikTok, LinkedIn, Threads, or Twitter/X shows a download action for each detected video in its Video tab; Substack and Reddit remain excluded.
- Tapping it stores one signature-verified, size-bounded copy under `MEDIA_ROOT/sha256/...` before downloading it to the device/browser.
- A second tap reuses the stored copy without fetching the social platform again.
- Expired or unsupported platform URLs fail clearly and can be retried after the note is refreshed.
- A missing or expired stored URL falls back to server-side extraction from the original post; an expired direct URL can additionally trigger one automatic note refresh and archive retry before it fails.
- Existing image archiving, image copy/save actions, video transcription, poster links, and transcript rendering continue unchanged.
- The app does not introduce video playback, a video viewer, bulk video download, background OS downloads, or automatic archival of all videos.

## Suggested implementation order

1. Generalize backend storage/downloading and file MIME serving.
2. Add on-demand enqueue/status service and routes.
3. Add backend unit and integration tests.
4. Add the model/API/platform client helpers.
5. Wire the Video-tab button and polling state.
6. Run API tests/typecheck and mobile unit tests/lint, then manually verify one stored and one unstored video on web and iOS.

## Delivery workflow

Implementation must not be done directly in the main checkout:

1. Start from an up-to-date `main`.
2. Create a separate Git worktree on a `codex/video-download` branch.
3. Implement and verify the feature entirely in that worktree.
4. Commit the scoped changes, push the branch, and open a pull request against `main`.
5. Include the UI mockup plus web/iOS verification evidence in the pull request description.
