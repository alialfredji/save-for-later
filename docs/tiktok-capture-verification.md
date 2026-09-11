# TikTok capture verification

Branch: `feat/capture-tiktok`, based on `b10a9f5`.

The adapter lives in `mobile/lib/capture/tiktok/index.mjs`. The existing pipeline
now dispatches TikTok as well as YouTube; `buildManualCapture` is the shared manual
entry point and the old YouTube name remains an alias. App labels are generic.
Share imports already infer TikTok and call the same preparation function.
The existing save-first persistence, live subscriptions, and repaired sync queue
are reused without changes.

Supported identity forms: creator video/photo, profile, live page, music, hashtag,
other TikTok pages, embed/player, share/video, and vm/vt/t share redirects. Page
types without public content fail enrichment while retaining the original receipt.
Known tracking parameters are removed; original submitted URLs remain immutable.

Public hydration and embed data plus oEmbed/metadata provide caption/title, author,
account URL, timestamp, statistics, duration, ordered photo URLs, video URL and
thumbnail, sound/link relations, subtitle tracks/text, selected raw content data,
source URLs, warnings, and extractor version. No authenticated API or credentials
are required. Arbitrary page scripts are never executed or stored.

Automated verification: 22 tests passed, including 10 TikTok tests and existing
YouTube/sync regressions. `npm run check` passed lint and formatting. `npx expo
export --platform ios --output-dir /tmp/tiktok-bundle` produced a Hermes bundle.
`npm run test:tiktok:live` tested all six TikTok links in `docs/links.md`: all
returned useful context. The supplied video returned one video; the photo post
returned two ordered images. Profile, both embeds, and share/video also passed.
Some photo/embed oEmbed calls return HTTP 400; public embed data succeeds and the
warning remains inspectable.

Parent review added shared `kind`/`position` media fields, thumbnail-only video
previews, per-hop TikTok redirect validation, and recursive removal of
credential-like debug fields. Unit tests, lint, formatting, six live links, and
the iOS bundle were rechecked after these changes.

Limitations: public captions are absent on the supplied video, reported as
`unavailable`; no local captured-media transcription engine is configured. Media
is a remote manifest, not an offline cache; signed URLs can expire. Comments,
private content, and live streams are not downloaded. Short-link redirects are
covered deterministically; a fresh real short link should be added when copied
from TikTok. TikTok availability can vary by region or anti-bot response.

Device/simulator verification is reserved for the parent agent's serialized
Metro queue and was not performed by this branch agent. Test on this branch with
Metro 8081: save each original link through Add new → Add a link; verify an item
appears immediately, enrichment changes independently of sync, context opens,
photo order is preserved, and failure retry works. Share video and photo directly
from TikTok repeatedly in the same app session; verify immediate appearance
without refresh. Save while offline, then reconnect and verify later items sync.

Merge guidance: independent platform branches overlap in pipeline/App/package
and links. Combine dispatch registrations and keep one generic manual entry point;
do not replace another platform's handler. Adapter/test/script files are isolated.
