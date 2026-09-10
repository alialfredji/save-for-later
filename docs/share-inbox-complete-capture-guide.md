# Share Inbox: Complete Capture Guide

Date: 2026-09-11

This note combines:

- the current `share-inbox` implementation;
- the test corpus in `docs/links.md`;
- official platform documentation;
- patterns used by mature readers, clippers, unfurlers, and archival tools.

It does not replace the existing extraction reports.

## Short answer

No single extractor can reliably capture every public share. The practical design is a layered, incremental pipeline:

1. Save the original share immediately.
2. Resolve its identity without losing the submitted URL.
3. extract post or page text;
4. enumerate every media item in order;
5. cache expiring media promptly;
6. transcribe video or audio as a separate job;
7. create linked articles, quoted posts, and threads as child records;
8. keep every successful result when another stage fails.

The saved object should therefore be a small graph, not a single flattened document.

```text
shared item
├── post or page body
├── media 1..n
│   └── transcript, when applicable
├── linked article 0..n
├── quoted or parent post 0..n
└── comments or replies 0..n
```

## What the existing project already proved

The inspected project at `/Users/alialfredji/dev/vibe-code/share-inbox` already implements most of the difficult local path:

- It saves the URL first, then enriches it.
- Enrichment and transcription have independent statuses and errors.
- Pending jobs resume after launch.
- Failed content and failed transcripts can be retried separately.
- It uses Defuddle, LinkeDOM, Turndown, platform-specific parsing, and oEmbed-style fallbacks.
- It finds social video URLs, downloads media into app cache, and transcribes locally.
- It preserves ordered multi-image posts for tested Instagram, TikTok, YouTube Community, and LinkedIn formats.

The physical-iPhone validation recorded in that repository showed these concrete results at the time of testing:

- YouTube video and Short captions were saved.
- TikTok video media and a local transcript were saved.
- A TikTok photo post retained 21 ordered images and correctly marked transcription `not_applicable`.
- An Instagram carousel retained seven ordered slides.
- An Instagram Reel retained preview images, video, and a local transcript.
- A YouTube Community post retained six ordered images.
- X post text, media, author, and title were captured.
- LinkedIn, Reddit, Substack, Threads, Pinterest, and generic articles produced useful content in the tested cases.

These are regression-test results, not permanent platform guarantees. Public HTML, embed pages, consent flows, and signed CDN URLs change often.

## The capture model

Keep three kinds of data separate.

### 1. The immutable receipt

Save this before making a network request:

```ts
type CaptureReceipt = {
  id: string;
  receivedAt: string;
  submittedUrl?: string;
  submittedText?: string;
  submittedFiles: LocalFile[];
  sourceApplication?: string;
};
```

The submitted URL is evidence. Never replace it with a redirect URL.

### 2. Extracted facts

Each fact needs provenance and freshness:

```ts
type Fact<T> = {
  value: T;
  source: "share" | "api" | "oembed" | "html" | "embed" | "derived";
  sourceUrl?: string;
  capturedAt: string;
  confidence: "high" | "medium" | "low";
};
```

Do not silently overwrite a stronger fact with a weaker scrape. For example, author data from an authenticated API should normally outrank a guessed HTML selector.

### 3. Related objects

Use relations rather than pasting everything into one body:

```ts
type RelationKind =
  | "links_to"
  | "quotes"
  | "replies_to"
  | "embeds"
  | "contains_media"
  | "has_comment";

type Relation = {
  fromId: string;
  toId: string;
  kind: RelationKind;
  position?: number;
};
```

This matters most for X posts containing a video and an external article. The post, video, transcript, and article are distinct objects with distinct retry behavior.

## Incremental job model

Use the same small state machine for every stage:

```ts
type JobState =
  | "pending"
  | "running"
  | "complete"
  | "partial"
  | "failed"
  | "not_applicable";

type ExtractionJob = {
  itemId: string;
  stage: string;
  state: JobState;
  attempts: number;
  nextRetryAt?: string;
  errorCode?: string;
  errorMessage?: string;
  extractorVersion: string;
  updatedAt: string;
};
```

Recommended stages:

```text
capture
→ identify
→ metadata
→ body
→ media_manifest
→ media_cache
→ transcript
→ linked_items
→ conversation
→ semantic_enrichment
```

Rules:

- A later failure never rolls back an earlier success.
- `partial` is a useful final state; it is not equivalent to failure.
- Each stage is idempotent.
- Jobs record the extractor version so old results can be reprocessed deliberately.
- Retry only the smallest failed dependency.
- If a signed media URL expired, rerun media discovery, then media cache, then transcription. Do not recapture the whole item.
- Limit automatic retries and use exponential backoff with jitter.
- Keep a manual retry action for permanent or platform-specific failures.

The existing app already follows the central part of this model: save first, enrich second, transcribe separately, and resume pending work after launch.

## Extraction order

Use the cheapest stable source first and treat later methods as fallbacks:

1. Shared text, URL, image, video, or file from the operating system.
2. Canonical URL, redirects, content type, and stable platform ID.
3. Official API, when the user has authorized it and its terms cover the item.
4. oEmbed and public metadata: Open Graph, Twitter Cards, JSON-LD.
5. Static HTML and reader-mode extraction.
6. Platform-specific public HTML or embed adapter.
7. Rendered browser capture for pages requiring JavaScript.
8. User-authorized capture for content visible only while signed in.
9. Local OCR, PDF extraction, speech recognition, and other derived data.

This resembles the layered behavior of readers and link-preview systems: Readwise accepts multiple capture routes and documents site-specific parsing limits; Slack and Discord fetch links to build previews; Notion offers a browser clipper; ArchiveBox deliberately preserves several representations rather than trusting one parser.[^1][^2][^3][^4][^5]

## Video transcription

Transcription is not part of initial capture. It consumes a cached media asset or a caption track and writes a derived artifact.

### Engine order

Use this order:

1. Platform-provided captions, when available and permitted.
2. Apple `SpeechAnalyzer` / `SpeechTranscriber` on iOS 26 or later.
3. On-device `SFSpeechRecognizer` only for short media.
4. Optional server-side speech-to-text, only with explicit product and privacy approval.

Store which engine produced the transcript. Never present generated speech recognition as an official caption.

### Apple local transcription

The existing app uses a native Swift module around `SpeechAnalyzer` and `SpeechTranscriber` on iOS 26. Apple describes this API as suitable for long-form and distant audio and says the model runs on device. Apple also requires applications to ensure that the language model asset is available; that asset may need to download before transcription starts.[^6]

The implementation:

- opens the cached media using `AVAudioFile`;
- selects a supported locale;
- downloads the system speech model when required;
- streams final results from `SpeechAnalyzer`;
- finalizes through the last audio sample;
- returns one completed transcript;
- serializes transcription jobs to avoid competing long-running analysis sessions.

The UI should distinguish:

```text
waiting for language model
downloading media
transcribing locally
complete
failed
```

`SFSpeechRecognizer` remains a fallback only for short assets. The current project caps that route at 55 seconds and requests on-device recognition. Apple exposes `requiresOnDeviceRecognition` specifically to prevent that recognition request from using the network.[^7]

### Media preparation

The tested TikTok and Instagram MP4 files opened directly with `AVAudioFile`; no separate conversion was needed. That should remain the fast path, not an assumption.

If the audio track cannot be decoded:

1. inspect the container and audio track;
2. extract or convert to a supported local audio file;
3. retain the original media asset;
4. transcribe the derived audio asset;
5. record the transformation and errors.

Do not keep remote signed playback URLs as the durable source. Cache the bytes while the URL is valid.

### Transcript record

```ts
type Transcript = {
  mediaId: string;
  text: string;
  language?: string;
  engine: "platform_caption" | "apple_speech_analyzer" | "apple_speech" | "server";
  generated: boolean;
  state: JobState;
  sourceTrackUrl?: string;
  createdAt: string;
};
```

If timestamps are available, store segments separately. A plain combined transcript can be generated for reading.

## Images, galleries, and carousels

Never model images as a single `imageUrl`. Model ordered assets:

```ts
type MediaAsset = {
  id: string;
  parentId: string;
  kind: "image" | "video" | "audio" | "document" | "thumbnail";
  position: number;
  remoteUrl?: string;
  localUri?: string;
  mimeType?: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
  altText?: string;
  expiresAt?: string;
  checksum?: string;
  provenance: string;
  state: JobState;
};
```

Required behavior:

- preserve source order;
- retain slide index even when a slide download fails;
- deduplicate exact repeated URLs without reordering;
- keep preview and original as different variants;
- store dimensions and alt text when supplied;
- cache expiring assets early;
- retain the manifest after individual downloads;
- cap asset count and byte size defensively.

The current project uses an ordered, URL-deduplicated collection with a 30-image limit. It has specific parsers for Instagram carousels, TikTok photo posts, YouTube Community multi-image posts, and LinkedIn document slides.

## Platform recipes

### YouTube videos and Shorts

Videos and Shorts use the same underlying video ID and caption-track model. Normalize both forms to a stable YouTube video identity, but retain the submitted URL.

Current implementation:

1. Fetch the public page with a fixed YouTube consent-choice cookie.
2. Keep the original video or Short URL when consent redirects occur.
3. Read inline player data.
4. If necessary, use Defuddle's YouTube adapter and its undocumented InnerTube player request.
5. Select a caption track.
6. fetch timed-text XML;
7. produce timestamped transcript sections and chapters.

The consent handling is an important existing “hack”: the earlier failure passed a consent redirect to the extractor, losing the Short identity. Preserving the submitted URL fixed that class of failure.

The official YouTube captions API is not a universal public-transcript endpoint. Caption listing and downloading use authorization, and caption download is intended for a video the authorized user can manage.[^8] The inline-player and InnerTube path therefore remains an unofficial, brittle adapter and must be isolated behind tests.

Fallback when captions are absent:

- mark caption extraction `not_applicable` or `failed` with a reason;
- optionally obtain media through a separately approved server-side adapter;
- run local speech recognition on a cached audio asset;
- do not bundle `yt-dlp` into the small iOS app. The original project rejected that path because of its Python/runtime footprint, maintenance burden, and App Store risk.

Comments are another independent stage. The official `commentThreads.list` endpoint accepts a `videoId`, pagination, and up to 100 threads per request; comments may be disabled or inaccessible.[^9] Fetch a bounded number and never block the root video capture.

### YouTube Community posts

The current adapter parses YouTube's `backstagePostRenderer` data:

- text and author;
- publication information and engagement counts;
- a single image or ordered `postMultiImageRenderer` images;
- linked video references.

A linked video should become a child item. Its caption/transcript job is separate from the Community post.

### X / Twitter

An X post can contain several independent things:

```text
post text
├── 0..n photos
├── 0..n videos or GIFs
├── quoted/replied-to post
├── native X Article or card
└── external article URL
```

The current implementation parses the username and status ID, then uses FxTwitter as a public third-party fallback. It obtains post text, statistics, photos, videos, and thumbnails. For video it chooses the lowest-bitrate valid HTTPS MP4 hosted on `video.twimg.com`; this reduces download cost before local transcription. X oEmbed is useful for post HTML but does not provide a durable direct video URL.

The official X API, when available, is the stronger source. Its post object can expose text, `article`, `article_title`, URL entities, attachments, and referenced posts; expansions can return author, media, quoted posts, and replied-to posts.[^10][^11]

For every URL entity:

1. retain the t.co URL as evidence;
2. prefer the API's expanded or unwound URL;
3. otherwise follow bounded redirects;
4. reject links that only identify the post's own media;
5. create an external-page child item;
6. run the normal article pipeline on that child;
7. preserve the X card title, description, and image even if the article fetch fails.

X documents expanded URLs and, in some products, unwound URL metadata including final URL, status, title, and description.[^12] The child still needs independent article extraction because preview metadata is not the article body.

For video:

1. save post text and media manifest;
2. cache the chosen MP4 immediately;
3. run Apple local transcription;
4. keep post and video even if transcription fails.

For images, preserve all photos in order. Do not count a video thumbnail as a photo unless the data model marks it `thumbnail`.

Important current gap: the inspected project enriches X posts and media, but it does not yet perform a complete recursive extraction of every attached external article as a separate child. This guide recommends that addition.

### Instagram

Prefer an authorized official API where product scope and account permissions allow it. Meta's official collection uses bearer tokens and account authorization; it is not a general anonymous API for arbitrary public posts.[^13]

For public fallback capture, the existing app:

- converts `/reel/`, `/p/`, and `/tv/` URLs to embed URLs;
- scans original and embed HTML;
- extracts `display_url` values and merges useful Open Graph images;
- discovers signed `video_url` values;
- preserves multiple carousel slides;
- downloads video before running Apple local transcription.

Keep the embed parser isolated. Inline JSON names and signed CDN formats are not stable contracts.

For a carousel containing video and images, create one ordered media manifest. Run transcription only for video slides. One failed slide must not discard the other slides.

### Threads

The official Threads API is OAuth-based and requires the user to authorize access. Meta documents text, image, video, carousel, link attachment, text attachment, and reply permissions in its official collection.[^14]

The existing public fallback:

- recognizes both `threads.net` and `threads.com`;
- derives an embed URL;
- extracts text and images from public HTML;
- scans the embed for supported video URLs.

Use the same local transcription pipeline when a video asset is successfully cached. This path exists in the implementation, but the repository's validation notes are stronger for Threads text/images than for Threads video transcription. Keep a dedicated regression fixture for it.

A Threads link attachment should be a child page, like an X external article. Replies require their own authorized or public-thread adapter and should be optional.

### TikTok

TikTok's public oEmbed endpoint returns title, author, thumbnail, and embed HTML for a supported video URL.[^15] Its official Video Object contains stable identity and descriptive fields, but even the documented cover image URL has a six-hour TTL.[^16] That is direct evidence that remote platform URLs must not be treated as permanent storage.

The existing app:

- derives `/embed/v2/{id}`;
- searches escaped inline JSON for `playAddr`, `play_url`, and related media keys;
- downloads the signed MP4 immediately;
- transcribes the cached video with Apple's local engine;
- detects `image_post_info` / `imagePost` for photo posts;
- recursively collects ordered `url_list` / `urlList` images;
- marks photo-post transcription `not_applicable`.

The photo-post JSON and playback URL logic are unofficial and brittle. Keep fixtures for video and photo formats, and expect key names to change.

### LinkedIn

Official LinkedIn APIs require authorization and product access; they are not a universal arbitrary-public-post reader.[^17]

The current project has two useful public strategies:

- resolve `lnkd.in` short links, then extract text, image, and metadata;
- detect document carousels, fetch their signed manifests, choose a suitable slide width, retain slides in order, and fetch the document transcript when exposed.

LinkedIn document manifests can expire. Save the manifest result and download slides promptly. Treat per-slide document text as a child artifact of that slide, not as a replacement for the post body.

### Reddit

Capture the submission as the root object and comments as a bounded tree:

- title, author, community, score, body;
- external link or hosted media;
- gallery images in order;
- parent/child comment IDs and depth;
- pagination placeholders such as “more comments”.

The current project successfully extracted a long text body in its fixture. Full conversation capture should be a separate job with explicit limits for comment count, depth, bytes, and time.

When the post links to YouTube or an article, create a child object and run the appropriate adapter. Do not replace the Reddit discussion with the linked page.

### Substack

Distinguish:

- article;
- Note;
- chat thread;
- image or multi-image Note;
- video Note;
- Note linking to another article.

Use article extraction for publications and a platform adapter for Notes/chat. Every attached external URL is a child. A video Note follows the same media-cache and local-transcription process if a usable media asset is exposed.

### Generic articles and unknown platforms

For any HTTPS page:

1. follow bounded redirects;
2. read canonical URL and content type;
3. collect Open Graph, Twitter Card, JSON-LD, and oEmbed metadata;
4. run Defuddle or Readability-style main-content extraction;
5. preserve cleaned Markdown plus source HTML only when storage policy permits;
6. collect meaningful images in document order;
7. create child items for embedded canonical media or explicitly attached links.

Open Graph and oEmbed provide structured previews, while Readability and Defuddle are useful generic article extractors.[^18][^19][^20][^21] They are complementary, not interchangeable.

For PDFs, extract embedded text first and use OCR only when needed. For images, keep the original and store OCR as generated text. Apple provides local PDF text and Vision text-recognition APIs.[^22][^23]

## Linked articles and nested capture

Use a small recursion policy:

```ts
type CrawlPolicy = {
  maxDepth: 2;
  maxChildrenPerItem: 10;
  maxTotalItemsPerCapture: 25;
  maxResponseBytes: number;
  allowedSchemes: ["https"];
};
```

Recommended behavior:

- Depth 0 is the shared object.
- Depth 1 includes explicit article cards, quoted posts, or directly attached links.
- Depth 2 is reserved for strongly typed embeds, not every hyperlink in an article.
- Ordinary hyperlinks inside an extracted article are recorded but not recursively fetched.
- Canonical URL and platform ID deduplicate children.
- Cycles are stopped by the visited identity set.

This captures the attached blog post in an X post without accidentally crawling the entire web.

## Conversations and comments

Comments are mutable, large, and often authorization-dependent. Keep them outside the critical path.

```ts
type ConversationPolicy = {
  enabled: boolean;
  maxComments: number;
  maxDepth: number;
  sort: "platform_default" | "top" | "new";
  includeDeletedPlaceholders: boolean;
};
```

Store:

- platform comment ID;
- parent ID;
- author and timestamp when visible;
- text and media;
- position or platform rank;
- deletion/unavailability marker;
- retrieval cursor and capture time.

Do not promise a “complete conversation.” Ranking, hidden replies, blocks, moderation, pagination, deletion, and API permissions make completeness unknowable. Report the captured count and truncation reason.

## Security and privacy

Any system that fetches user-submitted URLs is an SSRF target. Apply these checks on the first request and every redirect:

- HTTPS only by default.
- Reject credentials embedded in URLs.
- Resolve DNS and block loopback, private, link-local, multicast, metadata-service, and internal ranges.
- Revalidate after redirects and DNS changes.
- Allowlist platform API and media hosts when an adapter expects them.
- Limit redirects, response bytes, decompressed bytes, duration, and time.
- Validate MIME type from bytes, not only headers or file extensions.
- Never execute downloaded files.
- Isolate rendered-browser capture.
- Encrypt private local data and avoid logging tokens, signed URLs, cookies, transcripts, or article bodies.
- Keep authentication cookies scoped to the matching platform and never send them to linked sites.
- Strip tracking parameters only in a derived normalized URL; preserve the submitted URL.

OWASP's SSRF guidance recommends allowlisting where practical and blocking internal destinations when arbitrary URLs must be accepted.[^24]

Local speech recognition improves privacy, but the product should still disclose that a language model may download and that transcripts are generated from the user's saved media.

## Minimal implementation plan

### Phase 1: preserve the proven path

- Keep capture, enrichment, media caching, and transcript states separate.
- Keep the submitted URL immutable.
- Preserve ordered multi-image manifests.
- Continue iOS 26 local transcription with the short-file fallback.
- Add regression tests for every format in `docs/links.md`.

### Phase 2: child objects

- Add `items`, `relations`, `media_assets`, `transcripts`, and `jobs` tables.
- Make X/Threads/Substack link attachments separate child pages.
- Make quoted posts and linked YouTube videos separate child posts.
- Add bounded recursion and deduplication.

### Phase 3: reliability

- Record extractor version and provenance.
- Refresh expired media URLs without rerunning successful text extraction.
- Add per-platform fixtures and health checks.
- Detect sudden drops such as “carousel changed from seven images to one”.
- Keep failed raw metadata snippets only when privacy and storage policy permit.

### Phase 4: optional authenticated adapters

- Add official APIs only where their authorization and product terms match the user's data.
- Keep public fallback adapters because official APIs do not expose every arbitrary shared post.
- Add bounded conversation capture per platform.

## Acceptance matrix from `docs/links.md`

The existing link list should become a fixture manifest rather than an informal checklist:

| Platform | Required formats |
|---|---|
| LinkedIn | image, text, video, document carousel, comments |
| Threads | text, image, multiple images, video, link attachment, replies |
| Substack | Note, article, chat, image, multiple images, video, linked page |
| YouTube | watch video, Short, captions, Community image/gallery, linked video, comments |
| Reddit | text, image, gallery, external video, full bounded thread |
| Instagram | image, carousel, Reel, feed video |
| X | text, image gallery, video, transcript, quoted post, native/external article |
| TikTok | video, transcript, photo post |
| Pinterest | pin metadata and destination page |
| Generic | article, PDF, image, unknown URL |

For every fixture, assert separately:

```text
identity
text
author
published time
media count and order
local media cache
transcript state and engine
child relations
conversation count/truncation
provenance
retry behavior
```

A platform format passes even when an optional stage is unavailable, provided the root capture is durable and every missing part has an honest state and reason.

## Definition of a good share

A good saved share is not one where every possible field is populated. It is one where:

- the original receipt cannot be lost;
- the platform object is correctly identified;
- available text and media are preserved in order;
- ephemeral assets are cached when allowed;
- generated transcripts are labeled and retryable;
- linked articles and related posts remain distinct;
- partial failures are visible and recoverable;
- provenance explains where every important fact came from;
- security limits are applied consistently.

That is the closest practical meaning of “complete.”

## Sources

[^1]: Readwise. “[Saving Content to Reader](https://docs.readwise.io/reader/docs/saving-content).” Accessed September 11, 2026.
[^2]: Readwise. “[Parsing](https://docs.readwise.io/reader/docs/faqs/parsing).” Accessed September 11, 2026.
[^3]: Slack Developer Docs. “[Unfurling links in messages](https://docs.slack.dev/messaging/unfurling-links-in-messages/).” Accessed September 11, 2026.
[^4]: Discord. “[About Discord Link Previews and the Discordbot](https://support.discord.com/hc/en-us/articles/42500550752919-About-Discord-Link-Previews-and-the-Discordbot).” Updated August 5, 2026.
[^5]: ArchiveBox. “[Key Features](https://docs.archivebox.io/latest/README.html).” Accessed September 11, 2026.
[^6]: Apple. “[Bring advanced speech-to-text to your app with SpeechAnalyzer](https://developer.apple.com/videos/play/wwdc2025/277/).” WWDC25.
[^7]: Apple. “[requiresOnDeviceRecognition](https://developer.apple.com/documentation/speech/sfspeechrecognitionrequest/requiresondevicerecognition).” Accessed September 11, 2026.
[^8]: Google for Developers. “[Implementation: Captions — YouTube Data API](https://developers.google.com/youtube/v3/guides/implementation/captions).” Accessed September 11, 2026.
[^9]: Google for Developers. “[CommentThreads: list — YouTube Data API](https://developers.google.com/youtube/v3/docs/commentThreads/list).” Accessed September 11, 2026.
[^10]: X Developer Platform. “[Get Post by ID](https://docs.x.com/x-api/posts/get-post-by-id).” Accessed September 11, 2026.
[^11]: X Developer Platform. “[Expansions](https://docs.x.com/x-api/fundamentals/expansions).” Accessed September 11, 2026.
[^12]: X Developer Platform. “[Data enrichments](https://docs.x.com/x-api/enterprise-gnip-2.0/fundamentals/data-enrichments).” Accessed September 11, 2026.
[^13]: Meta. “[Instagram API](https://www.postman.com/meta/instagram/documentation/6yqw8pt/instagram-api).” Official Postman collection. Accessed September 11, 2026.
[^14]: Meta. “[Threads API](https://www.postman.com/meta/threads/documentation/dht3nzz/threads-api).” Official Postman collection. Accessed September 11, 2026.
[^15]: TikTok for Developers. “[Embed Videos](https://developers.tiktok.com/doc/embed-videos/).” Updated August 4, 2026.
[^16]: TikTok for Developers. “[Video Object](https://developers.tiktok.com/doc/tiktok-api-v2-video-object/).” Accessed September 11, 2026.
[^17]: Microsoft Learn. “[Posts API — LinkedIn](https://learn.microsoft.com/en-au/linkedin/marketing/community-management/shares/posts-api?view=li-lms-2026-03).” Accessed September 11, 2026.
[^18]: Open Graph Protocol. “[The Open Graph protocol](https://ogp.me/).” Accessed September 11, 2026.
[^19]: oEmbed. “[oEmbed specification](https://oembed.com/).” Accessed September 11, 2026.
[^20]: Mozilla. “[Readability.js](https://github.com/mozilla/readability/blob/main/README.md).” GitHub. Accessed September 11, 2026.
[^21]: Kepano. “[Defuddle](https://github.com/kepano/defuddle).” GitHub. Accessed September 11, 2026.
[^22]: Apple. “[PDFDocument.string](https://developer.apple.com/documentation/pdfkit/pdfdocument/string).” Accessed September 11, 2026.
[^23]: Apple. “[Recognizing Text in Images](https://developer.apple.com/documentation/vision/recognizing-text-in-images).” Accessed September 11, 2026.
[^24]: OWASP. “[Server-Side Request Forgery Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html).” Accessed September 11, 2026.
