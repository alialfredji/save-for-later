# Threads capture

Branch: `feat/capture-threads`, based on `b10a9f5`.

The platform adapter is isolated in `mobile/lib/capture/threads/index.mjs`. Shared pipeline and UI changes add Threads manual-link capture, pending/running/complete/failed enrichment, retries, and video thumbnail previews. Native share capture, immediate local persistence, separate cloud status, repeated-share updates, stale sync recovery, and the complete raw inspection view reuse the existing implementation.

## Supported URLs and extracted fields

Recognizes Threads `.com` and `.net` post permalinks, account profiles, share redirects, embed URLs, topics, feeds, and other platform pages. Canonical identities use `.com`; trackers such as `xmt`, `utm_*`, and `igsh` are removed without modifying the immutable original receipt. Topic/feed/other page enrichment depends on available metadata and has deterministic URL coverage, not live content fixtures.

Public extraction captures title, caption/body, account/display name, author URL, timestamp, language, available likes/replies/reposts/quotes/views, ordered mixed media, thumbnails, dimensions, alt text, public transcript text, external link previews, quoted/reposted content, and public conversation items. Public JSON and Open Graph/JSON-LD are parsed without executing scripts. Whole HTML, session JSON, logging tokens, organic tracking tokens, and auth values are not retained; privacy regression tests cover those fields.

Conversation capture takes only connections containing the requested post, excludes unrelated recommendations, deduplicates records, and caps at 50 items. It retains ordering, author continuations/replies, available root/parent-author context, child media, and linked URLs. Sharing a reply may expose the surrounding thread, including parent and sibling replies; these are explicitly labelled `public_thread_context`, not asserted to be direct replies to the saved item. Pagination and capture limits are explicit. No authenticated pagination or private replies are requested.

## Verification on 2026-09-11

- `npm test`: 23 passed (11 Threads tests plus existing YouTube/sync coverage).
- `npm run check`: zero-warning lint and formatting passed.
- `CI=1 npx expo export --platform ios --output-dir /tmp/threads-capture-export`: iOS Metro export passed (766 modules).
- `npm run test:threads:live`: eight of eight links passed, covering all four original share redirects plus canonical carousel/video, profile, and an author reply with a linked article.
- Original carousel: two images, 311-character body, six author continuations.
- Original image: one image, 45-character body, 20 public conversation items.
- Original video: one video plus thumbnail, 96-character body, 28 public conversation items in that response. Repeated fetches can return a different public reply subset.
- Original text: no media, 98-character body, 12 public conversation items.
- All four original links yielded author names, timestamps, and public counts. The video exposed no transcript; its transcript state is `unavailable`.

Native E2E remains pending. The parent agent reported the connected iPhone offline and native computer-use startup unavailable. This branch agent did not operate a device, simulator, or port 8081.

## Native test handoff

Serve this worktree on Metro port 8081 only while it owns the shared test device. Save each original URL through Add new → Add a link → Save and check immediate appearance, separate enrichment/cloud states, and All captured context. Share at least two different posts directly from Threads, then repeat an earlier share without restarting the app. Check carousel ordering, video thumbnail, conversation scope/count/truncation, quoted/link data, offline save/reconnect, interruption recovery, and retry after failure.

## Limits and merge guidance

Public HTML is unstable and may be rate-limited, login-only, deleted, or incomplete. Assets remain remote and can expire; this adapter does not archive media or run local speech transcription. External pages are retained as relations with available preview metadata; they are not recursively fetched. Private replies are not accessible. Conversation completeness is never inferred merely from a successful page request.

Merge independent platform branches by combining pipeline adapters and pending/retry platform lists. Preserve the generic `buildManualCapture` entry and YouTube-only compatibility export. Retain the generic `conversation` payload field added here. `App.js` also prevents video/audio URLs from being passed to an image renderer and uses video thumbnails when available. Combine package scripts and docs examples rather than replacing other branches' additions.
