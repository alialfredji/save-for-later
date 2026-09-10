# Share Inbox Extraction Research Report

## Conclusion

No application can extract every piece of context from every share.

A share target normally receives only what the sending app chooses to provide: a URL, text, one or more files, and sometimes a title or preview. iOS exposes typed extension items and lets Safari run optional page JavaScript; Android exposes typed `ACTION_SEND` data such as `EXTRA_TEXT` and `EXTRA_STREAM`.[^1][^2] Neither mechanism is a general handoff of the source app's cookies, account session, feed state, surrounding comments, or rendered screen.

Applications that appear to capture “everything” build a layered system around that small payload:

1. Save the exact incoming share immediately.
2. Resolve and classify any URL.
3. Read standard page metadata.
4. Extract the main document from HTML.
5. Use a platform-specific API or adapter.
6. Use rendered browser content when the user explicitly captures from a browser.
7. Analyze attached media with document parsing, OCR, or speech recognition.
8. Preserve every result with its source, confidence, and capture time.

The best practical design is not one universal scraper. It is a small common pipeline plus replaceable adapters.

## What established applications do

| Product pattern | Publicly documented behavior | What it means |
| --- | --- | --- |
| Readwise Reader | Its browser extension captures the page content already rendered in the browser. On mobile, a native app may provide only a naked URL; Reader specifically says authenticated Safari capture is stronger for paywalled pages.[^3] | Browser capture is the highest-coverage route for content the user can already see. |
| Notion Web Clipper | Desktop uses a browser extension; mobile uses the native share sheet. Notion says sites parse differently, it tunes major sites, and mobile clipping does not support every source app.[^4] | Large products still need site-specific rules and accept partial results. |
| Slack | A default crawler creates classic link previews. For private products, an installed app receives matching link events and returns an authenticated custom unfurl.[^5] | Public crawling and authorized first-party integrations are separate systems. |
| Discord | Discordbot visits a shared URL for title, description, and image; media may be cached and served through Discord infrastructure.[^6] | Fast preview systems usually fetch server-side and proxy media. |
| Firefox / Chrome reader modes | Readability and DOM Distiller score the DOM and remove navigation, ads, sidebars, and other non-primary content.[^10][^11] | Generic article extraction is heuristic, not exact. |
| Archive systems | ArchiveBox combines raw HTML, rendered SingleFile, screenshots, PDF, WARC, article text, metadata, and media tools.[^13] | Maximum fidelity requires multiple representations, not one parsed text field. |

Public documentation does not reveal each company's full internal pipeline. The common architecture above is observable; claims about proprietary ranking, anti-bot bypasses, or private platform partnerships would be speculation.

## The extraction layers

### 1. The share payload

Keep every representation provided by the operating system, not only the first URL:

- plain text and attributed text;
- one or more URLs;
- images, video, audio, PDF, and generic files;
- declared type identifiers and MIME types;
- filenames, byte sizes, and attachment order;
- any sender-provided title or preview metadata;
- a user note or tags entered in the share UI.

On Android, an image share may also contain an associated page URL in `EXTRA_TEXT`; the receiver must inspect both fields.[^2] On Apple platforms, Link Presentation can fetch or carry a URL's title, icon, images, and video for a rich preview, but this is preview metadata rather than complete page content.[^7]

The sender controls this layer. A YouTube app might share only a short URL. A browser might share a URL and title. A photo app might share the original image or a recompressed copy. The receiver cannot recover omitted source-app state from the share contract alone.

### 2. URL identity

Before content extraction:

- accept only `http` and `https`;
- preserve the exact input URL;
- follow a bounded redirect chain;
- record every redirect and the final URL;
- extract the platform object ID from known URL shapes;
- remove known tracking parameters only for deduplication;
- read `rel=canonical`, but do not overwrite the original URL;
- keep both a normalized URL fingerprint and a content fingerprint.

URL equality is weak. Readwise documents that the same article saved with different tracking parameters can evade URL-based deduplication.[^8]

### 3. Cheap public metadata

Fetch a bounded HTML response and read, in roughly this order:

- HTTP status, final URL, content type, length, language, and cache headers;
- `<title>`, description, canonical URL, favicon, author, and publication time;
- Open Graph fields such as `og:title`, `og:type`, `og:image`, and `og:url`;[^9]
- Twitter Card fields;
- Schema.org JSON-LD, microdata, and RDFa;
- oEmbed discovery and known provider endpoints; oEmbed is explicitly designed to turn a URL into a photo, video, or rich embedded representation without parsing the resource itself;[^12]
- RSS or Atom discovery;
- direct image, audio, video, caption, and download links.

This layer is fast and good for preview cards. It is not sufficient for full text, threads, carousels, replies, paywalls, or client-rendered applications.

### 4. Generic document extraction

Parse static HTML without executing page scripts. Score candidate blocks using text length, paragraph structure, headings, punctuation, link density, semantic tags, and repeated-layout penalties. Remove navigation, ads, cookie dialogs, related links, and hidden elements. Normalize links and images, sanitize the result, then convert it to Markdown or a small document tree.

Mozilla Readability returns title, byline, excerpt, language, publication time, cleaned HTML, and text, while warning that the output still needs sanitization.[^10] Defuddle follows the same general model, adds richer metadata and site-specific extractors, and may use provider fallbacks.[^11]

Run at least two extractors when quality matters. Select the result using simple checks: meaningful title, minimum text length, low link density, absence of interstitial phrases, and agreement with structured metadata.

### 5. Platform adapters

For a recognized URL, parse the stable object ID and prefer structured sources over brittle page selectors.

| Source | Strongest legitimate route | Typical fields | Main limit |
| --- | --- | --- | --- |
| YouTube | Data API for public video metadata and statistics; embed/oEmbed for presentation; captions or ASR for transcript | title, channel, description, date, duration, thumbnails, statistics, caption availability | Official caption listing/downloading requires OAuth; a transcript is not guaranteed.[^14][^15] |
| X | Post lookup API with requested fields and expansions | text/article, author, media, polls, place, referenced posts, metrics, language | Requires a bearer token and product access; public HTML is less stable.[^16] |
| TikTok | Public oEmbed for a URL; Display API for an authorized user's selected videos | title/description, creator, cover, duration, dimensions, counts, embed | Access is scoped; cover URLs expire, so store the object ID and refresh instead of trusting the CDN URL.[^17] |
| LinkedIn | Approved Posts API for permitted member or organization data | commentary, author, media, document/article data, lifecycle | Member-read permission is restricted and organization reads depend on roles.[^18] |
| Instagram / Threads / Facebook | Approved Meta APIs where the use case qualifies; otherwise public embed and page metadata | caption, author, preview, media, limited counts | Consumer/private content and full thread context are generally unavailable without approved authorization. |
| Reddit | Official structured post/comment API | Markdown body, author, gallery, counts, top-level comments and replies | OAuth, policy, moderation, quarantine, and pagination affect visibility. |
| Bluesky | Public AppView endpoints | post, author, embeds, parents, replies | Thread depth and service availability are bounded. `getPostThread` exposes ancestors and descendants directly.[^19] |
| Mastodon / ActivityPub | Instance REST API or dereferenceable ActivityPub object | content, author, media, counts, parent/child context | Instance policy and post visibility apply; public Mastodon status reads need no token unless the instance enables authorized fetch.[^20][^21] |
| Substack / newsletters | Article HTML, RSS/Atom, or the original forwarded email | full email/article body, author, date, links, images | A feed may contain only an excerpt; subscriber content needs the user's delivered email or browser-visible page. |
| Generic site | Metadata + JSON-LD + readability parser | title, author, date, body, images, links | JavaScript-only, login-gated, interactive, and non-article pages may remain partial. |

Undocumented page JSON, embed HTML, and third-party mirror services can improve coverage, but they should be optional fallbacks. They change without notice and introduce privacy, availability, and terms-of-service risk.

### 6. Rendered and authenticated capture

There are only three sound ways to capture content that an anonymous fetch cannot see:

1. **Browser-side capture.** A browser extension reads the DOM after the page has rendered. On iOS, Safari share/action extensions can run a preprocessing script and return selected page data to the extension.[^1] This can capture content visible in the user's authenticated Safari tab.
2. **An in-app browser session.** The user signs in inside a browser owned by this app. Its cookies may be used only inside that isolated session. This is high-maintenance and must be explicit.
3. **Official OAuth/API access.** The user authorizes defined scopes. Tokens belong in Keychain or an equivalent secure store, and only the minimum required scopes should be requested.

A share extension cannot copy login cookies from YouTube, Instagram, X, LinkedIn, TikTok, or another native app. Screen scraping another app in the background is also not a legitimate extraction route. If only the native app's URL is shared, private or personalized surrounding context is lost.

### 7. Files and media

An attachment contains information a URL parser will never see:

- **PDF:** embedded text, document metadata, outline, links, annotations, page images, then OCR for image-only pages. PDFKit exposes document-wide text directly when a text layer exists.[^22]
- **Image:** dimensions, color data, EXIF/IPTC/XMP, capture time, orientation, optional GPS, OCR text, barcodes/QR codes, faces/objects if needed, and a generated caption. Apple Vision supports on-device multilingual OCR.[^23]
- **Video:** container metadata, duration, dimensions, audio tracks, keyframes, OCR over selected frames, speech transcript, and chapters/scenes.
- **Audio:** duration, codec, tags, language detection, diarized transcript when useful.
- **Office/text files:** native text and metadata extraction, with a rendered preview fallback.

Do not silently retain sensitive EXIF/GPS data merely because it is available. Record that it existed, and keep or discard it according to an explicit privacy setting.

### 8. Semantic enrichment

After deterministic extraction, optional models can produce:

- summary and key points;
- topics and tags;
- named people, organizations, products, and locations;
- language and translation;
- duplicate/near-duplicate detection;
- image descriptions and transcript cleanup;
- relationships between the shared item, quoted content, replies, and linked pages.

Model output is derived context, not source context. Store it separately with model/version, input hash, and confidence. Never let a summary overwrite captured text.

## Minimal architecture for this application

The current app already has the right base: capture first, local persistence, anonymous enrichment, Defuddle, platform-specific fallbacks, media discovery, and on-device transcription. Keep that shape.

```text
share extension
  -> immutable capture record
  -> local enrichment queue
  -> URL/file classifier
  -> common metadata + document parser
  -> optional platform adapter
  -> optional OCR / transcript
  -> field-level merge with provenance
```

Use one small adapter contract:

```ts
type Fact<T> = {
  value: T
  source: "share" | "browser" | "official-api" | "oembed" |
          "page" | "extractor" | "media" | "third-party" | "model"
  capturedAt: string
  confidence: number
}

type ExtractedItem = {
  inputUrl?: string
  resolvedUrl?: string
  canonicalUrl?: string
  platform?: string
  objectId?: string
  title?: Fact<string>
  author?: Fact<string>
  publishedAt?: Fact<string>
  text?: Fact<string>
  media: Array<{
    url?: string
    localPath?: string
    mime?: string
    width?: number
    height?: number
    durationMs?: number
    altText?: string
    expiresAt?: string
  }>
  relations: Array<{ type: "parent" | "reply" | "quote" | "link"; id: string }>
  metrics?: { likes?: number; replies?: number; shares?: number; views?: number; capturedAt: string }
  warnings: string[]
}
```

Merge by field, not by extractor. Keep conflicting facts when useful. A platform API may be best for counts, browser DOM best for a paywalled body, the share payload best for the user's selected text, and OCR best for words embedded in an image.

## Recommended order of work

1. **Harden URL fetching first.** Block loopback, link-local, private, multicast, and cloud-metadata destinations for IPv4 and IPv6; resolve and re-check every redirect; restrict ports and schemes; strip credentials; cap redirects, bytes, decompressed bytes, time, and concurrency. OWASP treats arbitrary URL fetching as an SSRF boundary and notes that redirects and DNS behavior can bypass naive validation.[^24]
2. **Add field-level provenance.** This prevents weak fallbacks from overwriting stronger facts and makes failures explainable.
3. **Add file extraction.** PDF text, image metadata, OCR, and local video/audio transcription yield large coverage gains without platform fragility.
4. **Add Safari preprocessing.** Send canonical URL, selection, title, article HTML or cleaned DOM, and visible metadata from Safari only. Make the captured-page origin obvious to the user.
5. **Prefer official/open adapters.** Start with YouTube metadata, Bluesky, Mastodon/ActivityPub, Reddit, and permitted TikTok/X/LinkedIn access. Cache by stable object ID and timestamp volatile counters.
6. **Add a backend only when needed.** A worker improves retries, headless rendering, durable media download, and enrichment after the app closes. It changes the privacy model and does not create access to private content.
7. **Use headless rendering as a bounded fallback.** Disable downloads and dangerous schemes, isolate each job, intercept requests, and keep strict CPU/memory/time budgets.

Do not begin with credential reuse, broad headless scraping, or dozens of hard-coded selectors. Those approaches create the most security and maintenance cost while still failing on private or personalized content.

## Definition of “complete”

For each saved item, expose three states:

- **Captured:** the exact share payload is safely stored.
- **Enriched:** one or more deterministic sources added facts.
- **Partial:** known context could not be obtained, with a reason such as `login_required`, `sender_only_shared_url`, `api_not_authorized`, `media_expired`, `render_required`, or `unsupported_type`.

That is the honest product contract. “Capture everything” is impossible; “capture everything supplied, then enrich as far as authorized and technically available” is achievable.

## Sources

[^1]: Apple. “[App Extension Programming Guide: Handling Common Scenarios](https://developer.apple.com/library/archive/documentation/General/Conceptual/ExtensibilityPG/ExtensionScenarios.html).” Accessed September 11, 2026.
[^2]: Android Developers. “[Receive simple data from other apps](https://developer.android.com/develop/ui/compose/sharing/receive).” Accessed September 11, 2026.
[^3]: Readwise. “[Saving Content to Reader](https://docs.readwise.io/reader/docs/saving-content).” Accessed September 11, 2026.
[^4]: Notion. “[Web Clipper](https://www.notion.com/help/web-clipper).” Accessed September 11, 2026.
[^5]: Slack Developer Docs. “[Unfurling links in messages](https://docs.slack.dev/messaging/unfurling-links-in-messages/).” Accessed September 11, 2026.
[^6]: Discord. “[About Discord Link Previews and the Discordbot](https://support.discord.com/hc/en-us/articles/42500550752919-About-Discord-Link-Previews-and-the-Discordbot).” August 5, 2026.
[^7]: Apple. “[Link Presentation](https://developer.apple.com/documentation/linkpresentation).” Accessed September 11, 2026.
[^8]: Readwise. “[Parsing](https://docs.readwise.io/reader/docs/faqs/parsing).” Accessed September 11, 2026.
[^9]: Open Graph Protocol. “[The Open Graph protocol](https://ogp.me/).” Accessed September 11, 2026.
[^10]: Mozilla. “[Readability.js](https://github.com/mozilla/readability/blob/main/README.md).” GitHub. Accessed September 11, 2026.
[^11]: Kepano. “[Defuddle](https://github.com/kepano/defuddle).” GitHub. Accessed September 11, 2026.
[^12]: oEmbed. “[oEmbed specification](https://oembed.com/).” Accessed September 11, 2026.
[^13]: ArchiveBox. “[Key Features](https://docs.archivebox.io/latest/README.html).” Accessed September 11, 2026.
[^14]: Google for Developers. “[Videos: list — YouTube Data API](https://developers.google.com/youtube/v3/docs/videos/list).” Accessed September 11, 2026.
[^15]: Google for Developers. “[Implementation: Captions — YouTube Data API](https://developers.google.com/youtube/v3/guides/implementation/captions).” Accessed September 11, 2026.
[^16]: X Developer Platform. “[Get Posts by ID](https://docs.x.com/x-api/posts/get-post-by-id).” Accessed September 11, 2026.
[^17]: TikTok for Developers. “[Video Object](https://developers.tiktok.com/docs/en/tiktok-api-v2-video-object).” Updated August 24, 2026.
[^18]: Microsoft Learn. “[Posts API — LinkedIn](https://learn.microsoft.com/en-au/linkedin/marketing/community-management/shares/posts-api?view=li-lms-2026-03).” Accessed September 11, 2026.
[^19]: Bluesky Protocol Services. “[Viewing threads](https://bsky.network/docs/bluesky-api/viewing-threads/).” Accessed September 11, 2026.
[^20]: Mastodon. “[Statuses API methods](https://docs.joinmastodon.org/methods/statuses/).” Accessed September 11, 2026.
[^21]: W3C. “[ActivityPub](https://www.w3.org/TR/activitypub/).” Recommendation, January 23, 2018.
[^22]: Apple. “[PDFDocument.string](https://developer.apple.com/documentation/pdfkit/pdfdocument/string).” Accessed September 11, 2026.
[^23]: Apple. “[Recognizing Text in Images](https://developer.apple.com/documentation/vision/recognizing-text-in-images).” Accessed September 11, 2026.
[^24]: OWASP. “[Server-Side Request Forgery Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html).” Accessed September 11, 2026.
