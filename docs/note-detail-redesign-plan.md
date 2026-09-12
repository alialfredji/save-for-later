# Note detail redesign: decision draft

## Goal and direction

Make a saved item pleasant to read and useful to act on without exposing every captured field at once. Keep the current native-feeling, monochrome visual language: warm off-white page, dark text, hairline separators, compact controls, and system-like navigation. This is an information-architecture change, not a new visual brand.

Recommendation: one item screen with a stable **Read** destination, a stable **My notes** destination for captured items, and content-driven destinations for **Images**, **Video**, **Comments**, and **Article**. A plain personal note remains a simple editor/reader without tabs. The screen uses the same shell and actions for `note`, `link`, and `social`, but does not force the same content sections on all three.

## Evidence from the current app

- `mobile/App.js` currently renders source actions, an inferred title/body, all engagement, media, transcripts, public comments, related links, article text, and the personal annotation in one scroll. Long transcripts and page-extracted text dominate the reading surface.
- The API item types already are `note`, `link`, and `social`. A saved item has top-level `sourceUrl`, `canonicalUrl`, `annotation`, `tags`, and `processStatus`; structured captured data lives in `payload`.
- The live local Docker database inspected on 2026-09-12 contained 129 links, 79 social items, and 2 personal notes. Every concrete URL in `docs/links.md` was present as an exact `source_url` (including Substack and Reddit); no additional capture run is needed merely to populate this design exercise. This is a test-heavy corpus, not a production completeness claim.
- Content is genuinely optional. The database has 8 LinkedIn items with captured comments, but none of the current Threads items has captured comments. It has zero populated `payload.articles` arrays, despite the schema supporting articles. Reddit's four documented items are saved but currently failed. Do not promise an article or comment view based only on a platform name.
- Captures can be partial. A comment sample has `capturedCount`, optional `reportedCount`, and `truncated`; transcripts have pending/running/partial/failed/complete states. The UI must distinguish “not captured” from “none exist.”
- The current detail URL helper reads legacy `payload.resolved_url`/`payload.capture.submitted_url`/`payload.submitted_url`, while all 208 captured link/social rows have a top-level source or canonical URL and none has those legacy payload URL fields. Source actions should resolve the top-level canonical URL first, then the submitted source URL. The API content contract also omits `title`, `description`, and `siteName` even though the client normalizer and populated link rows use them; align the contract before relying on those fields in new writes.

## Information hierarchy

1. Persistent chrome: back, a quiet item-type/source label, and an overflow menu for edit, tags, retry, and delete. Destructive actions do not compete with reading actions.
2. Identity: for social, platform + author/handle + post date when known; for links, site + actual page title/domain; for a personal note, no forced metadata heading.
3. A compact pair of source actions for link/social: **Open original** and **Copy link**. Both remain easy to find without scrolling through the captured text. If no valid HTTP(S) URL exists, show an unavailable state, not an inert button.
4. One selectable reading body. Source content and the user's own annotation never merge into a single text block.
5. Low-priority context: up to three available engagement metrics in one quiet row, captured timestamp/partial-state disclosure, related links, and tags. A full metric dump is not the hero.

## Destinations and visibility

| Item | Destinations | Opening view |
| --- | --- | --- |
| Personal note | No tabs | First line is the dashboard/list label; open the full note once, selectable and editable. |
| Link | Read, My notes, plus Images/Video/Article only if populated | Actual page title, site, short description or readable body, source actions. Avoid presenting a scraped navigation dump as an article. |
| Social | Read, My notes, plus Images/Video/Comments/Article only if populated or a relevant processing job exists | Author identity, complete post text, source actions, restrained metrics. |

Keep **Read** and **My notes** first so personal annotations are not buried beyond a long media-tab strip. On narrow phones, the tab row scrolls horizontally with a visible selected state; tabs are labeled, not icon-only. Omit empty media/article tabs. Show Comments when a capture attempt/result exists, even if zero items, to explain “No public comments captured”; do not show it solely because the platform can have comments. Show Video for a video asset or transcription job, including failed/pending states, not only after transcript success.

An alternative is a single Read page with collapsed sections and an in-page index. It saves horizontal navigation but makes long transcripts, comments, and galleries compete for scroll position again. Prefer focused destinations unless testing shows frequent cross-reference between post and notes. A future large-screen layout could show Read and My notes side by side; do not build that complexity in the phone MVP.

## Per-destination behavior

- **Read:** show original post text verbatim as selectable text, not a synthetic title plus the same first sentence. Social items do not need a stored title merely to make the detail screen work. Derive a short list/dashboard label from the first meaningful text line, with author/platform fallback. Links use `content.title` when present, then domain; retain the full body separately. For personal notes, the first line is a list label, as in a simple notes app, but the open view does not duplicate it as a second heading.
- **My notes:** independent `annotation` editor for link/social, always available, with a gentle empty prompt and Save/Done. Do not call public comments “Your comment.” A plain note uses `annotation` as its own content and needs no second personal-notes tab. Add “Copy all” in the section action menu; native selection handles partial copying.
- **Images:** ordered gallery using `position`, thumbnail grid for several images, full-screen viewer on tap, alt text where available. In the viewer offer Copy image, Save image to Photos (iOS) / Download (web), Share, and an overflow action to save all. If an authenticated stored file exists, prefer it over a remote URL; a failed/expired source yields a visible retry/error state. Do not silently turn a video thumbnail or an author avatar into a post image.
- **Video:** preview/thumbnail, duration if known, and **Watch original** as the reliable fallback. Transcript starts collapsed or below the preview rather than on the landing view. Once opened, the entire transcript remains selectable and has **Copy transcript**. For multiple videos, select the video first and associate each transcript by media ID/position; pending/failed/partial states show honest status and a retry action. An unavailable video download is not advertised as playable offline.
- **Comments:** show only captured public comments, preserve order and `parentId` nesting where present, identify author/date and any attached media. Header says “10 captured” or “10 of 42 reported” and warns when truncated; **Open original** leads to the full conversation. Do not equate the public comment sample with the complete discussion.
- **Article:** appear only when extracted article text is actually stored. Render title/byline/date and selectable long-form text, with Copy all and Open article. A mere outbound URL stays under related links in Read, not an empty Article tab. The current database has no populated article payloads, so this state requires a fixture and extraction work before shipping.

## Source actions and copy rules

- Always prefer `canonicalUrl` for Open/Copy when valid, fall back to `sourceUrl`; label the action “Open original” for link/social. Do not expose internal storage URLs or bearer tokens in the clipboard/share sheet.
- Selectable text for source body, personal note, transcript, public comment, and article. Provide an explicit Copy all only for long bodies where selecting everything is cumbersome; do not put a copy icon on every paragraph.
- Image copy is binary clipboard content, not a copied remote URL. Saving a single image or all images uses authenticated file bytes when available, asks for system permissions only at the point of saving, and reports per-image failures without claiming success for the whole batch.

## Data contract and derivation

The initial redesign can be a presentation-layer change over the existing `saved_items` row and schema-v1 payload. Do not add six tab-specific tables or a new `title` column prematurely. Define a small derived view model: item kind, identity/title, original URL, ordered image media, ordered video media with transcript/job states, comments capture, extracted articles, related links, engagement, and annotation. Keep source data and personal annotation separate.

Before implementation, reconcile the API `payload.content` schema with the normalizer's `title`, `description`, and `siteName`; verify that local cache, sync, and API round-trips preserve these fields. Audit legacy payloads and null media URLs. The raw extraction is useful for diagnostics, but the detail UI should consume normalized payloads rather than provider-specific JSON. Media provenance (`storagePath` versus `sourceUrl`) and extraction status remain attached to the relevant item, not rendered as a giant debug section.

## Incremental delivery and checks

1. Correct original-link resolution and payload contract; add fixture-backed tests for link/social URL actions and link title/description round-trip.
2. Extract the derived detail view model and split Read/My notes. Preserve existing editing, tags, retry, local-first sync, accessibility labels, and back-swipe behavior.
3. Add conditional Images, Video, Comments, Article views and native image viewer/actions. Test both iOS and web handling, media failures, transcript status transitions, selection, and copy-all feedback.
4. Verify against representative saved rows: LinkedIn video/comments and 12-image carousel, Threads text-only and image/video, YouTube transcript, Instagram/TikTok video, X text/images/video, generic long-text link, Substack link/social, failed Reddit, and a plain note. Verify at 320px, large text, screen reader, offline/expired media, and dark-system appearance if supported.

This draft is a design plan and prototype, not a change to the running app or captured records.
