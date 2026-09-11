# LinkedIn capture

Branch: `feat/capture-linkedin` (base `b10a9f5`).

## Implemented

- An isolated public extractor in `mobile/lib/capture/linkedin/index.mjs`.
- LinkedIn posts and feed/embed URNs, articles (`/pulse/`), profiles, organizations, jobs, events, newsletters, video paths, other LinkedIn pages, and `lnkd.in` redirects. Content availability depends on the public page; URL recognition does not promise authenticated content access.
- Canonical identity and identifiers, tracking removal, original submitted URL retention, title/body, author/profile URL, timestamps, statistics, media, thumbnails, sampled public comments, linked URLs found in post text, and inspectable public structured metadata.
- Document manifests, ordered slides (up to 100), preview fallback, and per-page document text when publicly supplied. No private API or account credentials are used.
- Manual Add a link and incoming shares use the same pending/running/complete/failed lifecycle, local persistence, retry, and cloud sync as YouTube. Generic UI wording and `buildManualCapture` preserve the YouTube compatibility entry point.
- Bounded requests, six-hop allowlisted redirects, credential omission, response-size limits, and HTTPS-only allowlisted media resources.

## Validation

On 2026-09-11:

- `cd mobile && rtk npm test`: 20 passed (8 LinkedIn tests plus existing YouTube/sync tests).
- `rtk npm run check`: lint and formatting passed.
- `rtk npx expo export --platform ios --output-dir /tmp/linkedin-metro-export --max-workers 2`: passed, 766 modules, Hermes bundle generated.
- `rtk npm run test:linkedin:live`: all three unique LinkedIn links currently in `docs/links.md` passed. The repeated video URL is intentionally deduplicated by the script.

| Shared URL | Live result |
| --- | --- |
| `https://lnkd.in/p/gXrvRHKc` | Susan Chen; one image; 10 public comments |
| `https://lnkd.in/p/grnYjjWg` | Pascal BORNET; 317-character caption; video and thumbnail; 10 public comments |
| `https://lnkd.in/p/ghz4V7cy` | Addy Osmani; 2,850-character post; 12 ordered document slides; 10 public comments |

## Limitations

Public pages can be login gated, rate limited, or change structure. Such failures retain the saved receipt and offer retry. Public comments are a sample, not the full discussion. This branch stores remote media URLs and manifests, not durable offline media copies. Signed media can expire. Linked URLs are relations, not recursively fetched articles. Video captions are captured if supplied as public structured transcript text; this branch does not synthesize speech transcription. The live video exposed no captions; the document transcript endpoint returned 12 empty strings, recorded as a warning. No authenticated download or accessibility gate is bypassed.

## Device handoff

Device/Simulator operations and port 8081 are reserved for the parent agent's serialized testing. Automated bundling is complete; physical-device behavior has not yet been verified on this branch. The parent agent found the connected device offline and computer-use startup unavailable during this run.

1. Serve this worktree through Metro on port 8081 using the existing dev client.
2. Add each supplied LinkedIn URL through Add new → Add a link → Save. Confirm immediate appearance, pending/running enrichment, then extracted content and independent cloud sync state.
3. Share each URL from LinkedIn into the iOS app while it remains open. Repeat a share in the same session and confirm immediate appearance without reopening.
4. Inspect All captured context: image, video URL/thumbnail, 12 document slides, author/body, public comments, canonical identity, raw metadata, and transcript limitations.
5. Save while offline, restore network, and confirm later items continue syncing. Retry an enrichment failure and confirm the original receipt stays intact.

## Merge guidance

The platform module, test, live script, and this report are independent. Other platform branches may also edit the provider registry in `pipeline.mjs`, the generic `buildManualCapture` entry point/UI strings in `App.js`, and package scripts. Combine registry entries and script keys; retain one generic entry point and the YouTube-only compatibility wrapper.
