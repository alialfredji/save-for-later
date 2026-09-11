# Instagram capture

Branch: `feat/capture-instagram`, based on `b10a9f5`.

Instagram extraction lives in `mobile/lib/capture/instagram/index.mjs`. The shared pipeline accepts manual Instagram links and native share receipts, preserves the original submitted URL, and persists pending/running/complete/failed enrichment states independently of cloud sync. Existing local-first updates, repeated-share handling, stale sync recovery, retry controls, and All captured context remain in use.

## Supported URLs and public data

- Posts, Reels, video/legacy IGTV, account-prefixed permalinks, profiles, share redirects, `instagr.am`, and `ig.me`.
- Story/highlight, live, audio, hashtag/location, channel, and other Instagram routes are recognized and saved. Enrichment is limited to publicly exposed page data; private or expired content can fail without losing the saved receipt.
- Tracking is removed from canonical URLs. Carousel `img_index` is retained. Original receipt values remain unchanged for inspection.
- Extracts caption/body, title, author/account, publication time, available counts, ordered mixed carousel media, thumbnails, dimensions, alt text, linked URLs, and embedded public transcript text.
- Public page and embed fallbacks preserve sanitized source metadata, identifiers, media identifiers, extractor version, and capture time. Executable scripts are never evaluated; whole HTML, organic tracking tokens, cookies, and session JSON are not retained.
- Anonymous requests use no credentials, a timeout, response-size checks, and bounded Instagram-only redirects. Media/related URLs exclude credentials, ports, IP literals, and local hostnames.

## Verification on 2026-09-11

- `npm test`: 21 tests passed, including nine Instagram tests and the existing YouTube/sync tests.
- `npm run check`: lint with zero warnings and repository formatting passed.
- `CI=1 npx expo export --platform ios --output-dir /tmp/instagram-capture-export`: iOS Metro export passed (766 modules).
- `npm run test:instagram:live`: all seven Instagram examples in `docs/links.md` returned public context. Original examples yielded one video for each video link, ten ordered carousel images, and one image for the image post; all four included captions, author names, and statistics. Added profile, profile redirect, and legacy video-route examples also passed.
- Native E2E remains pending: parent agent found the connected iPhone offline and native computer-use startup unavailable. No device/simulator or port 8081 was operated by this branch agent.

## Native E2E handoff

Serve this worktree through Metro on port 8081 while no other branch owns the device. Test Add new → Add a link → Save for each original Instagram example; verify the item appears immediately, then its separate enrichment/cloud states update. Inspect All captured context, including ten carousel slides and video thumbnails. Share two different posts from Instagram without restarting this app, then share a previously used post again. Check offline save/reconnect, interruption during enrichment, failure retry, and later-item sync after interruption. Confirm no refresh/reopen is needed.

## Limitations and integration

Public Instagram HTML is an unstable fallback and may be rate-limited or require login. No private authenticated APIs are used. Comments and replies are not enumerated. Missing video transcripts are marked unavailable; local speech transcription is not implemented by this adapter. Media URLs are retained remotely and may expire; assets are not archived. Linked URLs are retained as relations without recursively fetching their pages. Stories/highlights/live/audio are URL-supported, with deterministic classification tests, but have no live content fixtures in this branch.

Independent platform branches overlap in `pipeline.mjs` and `App.js`; combine adapter registrations and pending/retry platform lists rather than replacing another branch's implementation. `buildManualCapture` is the generic UI entry; the existing YouTube-only export remains for compatibility. The Instagram extractor, test, and live script can be merged independently. Keep each platform's package script and documentation examples.
