# X / Twitter capture verification

Branch: `feat/capture-twitter`, based on `b10a9f5`.

## Implementation

All X-specific extraction lives in `mobile/lib/capture/twitter/index.mjs`.
The generic pipeline dispatches X or YouTube, preserves adapter child records,
and shares the existing save-first persistence, live share subscriptions, and
sync recovery. `buildManualCapture` replaces the platform-specific App entry;
`buildManualYouTubeCapture` remains an alias. Generic context/retry wording is
used. Video and GIF previews display their thumbnail rather than loading the
video URL into an Image component. Media uses shared `kind` and `position` fields.

URL identities include X/Twitter desktop/mobile status URLs, `/statuses/`,
`/i/web/status/`, photo/video suffixes, profiles, native articles, Spaces, other
platform pages, and t.co receipts. Tracking parameters are removed from the
derived canonical URL; the original receipt remains unchanged. Posts and profiles
have public enrichment. Native articles are extracted in full when included in a
public post/quote response. Standalone article/Space/page links are saved but
report unsupported public extraction rather than inventing content.

Captured fields: full public post text, author/account and identifier, timestamps,
language, engagement counts, ordered images, direct MP4 variants (lowest bitrate
selected), thumbnails, duration, polls/community notes when present, reply and
quote relationships, native article blocks and cover media, external-link
evidence and card metadata, selected sanitized raw data, source names, warnings,
and extractor version. Quoted posts retain separate child records and attached
articles retain separate grandchildren; the supplied full article bodies measured
11,814 and 8,695 characters.

Sources: X public syndication plus the public third-party FxTwitter API for full
long posts, media, and articles. No credentials or private account data are used.
Only fixed source hosts are requested. Media hosts are allowlisted. Third-party
post use can be disabled with the adapter's `allowThirdParty: false` option;
profiles require FxTwitter. Raw auth/token/cookie/session fields are filtered and
credential-bearing query values redacted. Public source requests omit cookies and
reject redirects; each has a timeout and response length limit.

## Verification

- `npm test`: 27 passed, including 15 X tests and existing YouTube/sync regressions. Short-link regressions cover built-in t.co → X resolution, relative/multiple trusted hops, rejecting external/credential-bearing/custom-port destinations before requests, six-request limits, missing Location headers, timeouts, and injected resolver compatibility.
- `npm run check`: lint and formatting passed.
- `npx expo export --platform ios --output-dir /tmp/twitter-bundle`: Hermes export
  passed, 766 modules.
- `npm run test:twitter:live`: all ten X URLs in `docs/links.md` tested; nine
  enriched. The original KnotsOfSol image post returned a public syndication
  tombstone and FxTwitter 404. The script intentionally exits 1 for this failure.
- Verified supplied video/text/quoted-article posts, additional public photo,
  NASA two-photo gallery, profile, direct article-containing post, and video media
  suffix URL. No device or simulator was operated by this agent; the parent
  reported the physical device offline and native computer-use unavailable.

## Limitations and device handoff

The public sources did not return subtitle tracks for the live videos. Transcript
state is `unavailable`; this branch does not implement local captured-media speech
recognition or offline media caching. Media URLs may expire. Reply relations are
recorded without crawling an entire conversation.

External links remain distinct child records with available card context and a
`partial` state. Full external article extraction requires an injected safe
`enrichLinkedUrl` implementation. t.co links now use a built-in resolver that
requests only exact allowlisted HTTPS t.co, X, and Twitter hosts, omits credentials,
uses manual redirects, and validates each Location before the next request. It
has a six-request limit and a maximum 12-second overall resolver timeout. Once a
post/profile destination is identified, existing public API enrichment proceeds
without requiring a successful final HTML page. Arbitrary external destinations
are rejected. Injected `resolvePublicUrl` remains supported with destination
validation. External article fetching still requires a safe transport because
React Native cannot pin DNS for arbitrary destinations.
This does not block full native X Articles included in post responses.

Short-link follow-up verification passed all 27 tests, lint/formatting, and an iOS
Metro/Hermes export at `/tmp/twitter-shortlink-export`. No real t.co fixture was
supplied; redirect behavior was verified with deterministic response fixtures.

On a device with Metro 8081 serving this branch, manually save all supplied X
links and verify immediate visibility before enrichment, independent sync status,
video thumbnail display, ordered photo media, inspectable quote/article records,
and failed-post retry. Share several X posts repeatedly during one session and
verify no refresh/reopen is required. Save offline, reconnect, and ensure later
captures sync after earlier failures. These device checks remain unverified.

Merge notes: platform branches overlap in `App.js`, `capture/pipeline.mjs`,
`package.json`, and `docs/links.md`. Merge dispatch handlers, generic entry aliases,
and scripts rather than replacing another platform's registration. Preserve
`result.relatedItems` before the YouTube relation fallback. Adapter, test, live
script, and this report are otherwise isolated.

References read: task/guide, root and mobile AGENTS, YouTube implementation,
commits `66d8deb` and `e2058c4`, Expo SDK 57 reference, and
[FxEmbed API documentation](https://docs.fxembed.com/api/introduction/).
