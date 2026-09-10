# Share Inbox Extraction Report

This report describes the implementation in `/Users/alialfredji/dev/vibe-code/share-inbox` as inspected on 2026-09-10. It distinguishes what the app receives from the iOS share sheet, what it fetches afterward, and whether any source-platform login session or cookie is involved.

## Short answer: does it use the user's platform session?

No. The current app does **not** read or reuse the user's authenticated session from YouTube, X, LinkedIn, Instagram, TikTok, Safari, or another source app.

iOS gives the share extension an `NSItemProvider` payload, usually a public URL and sometimes text or a file. It does not give the extension the source app's cookies, access tokens, rendered page DOM, or account session. The host app subsequently makes its own unauthenticated HTTP requests to the shared URL and to selected public metadata/embed services.

There is one deliberately supplied cookie in the code: YouTube requests include `Cookie: SOCS=CAI`. This is a fixed Google consent-choice cookie used to reduce consent-page redirects. It is not a login cookie, is not read from the YouTube app or Safari, and does not grant access to private content.

The app itself also has no account or backend session in this flow. Saved items and extracted content are stored locally in SQLite.

## End-to-end share flow

1. In a source app, the user selects **Share** and chooses Later.
2. The generated iOS share extension examines every `NSItemProvider`. It accepts web URLs, text, images, videos, PDFs, and other files.
3. The extension serializes the raw payload into the shared App Group's `UserDefaults`, then completes the extension request. Expo's current extension integration opens the containing app.
4. The React Native host reads both the raw payload and Expo's resolved payload snapshots. Resolved payloads are useful for copied attachments and normalized local URIs; they are not a fetched webpage DOM or a source-app browser session.
5. `buildSavedItem` extracts the first URL and readable text, infers the item kind, labels known platforms from the hostname/path, and creates a fingerprint from the raw payload.
6. The item is inserted immediately into local SQLite. The fingerprint is unique, so an identical raw share payload is ignored as a duplicate. The App Group payload is then cleared.
7. If the item contains a URL, enrichment starts asynchronously while the host app is open. The original saved row remains available even if extraction fails.
8. Successful enrichment stores metadata, Markdown content, images, media information, and engagement counts. Images are then copied into the app's local cache when possible.
9. If extraction exposes a supported direct video URL, a separate on-device transcription job downloads the media and uses the native speech transcriber. Page extraction and transcription have independent statuses and retry paths.
10. On launch, the app resumes items left in `pending` enrichment or transcription states. A failed extraction keeps the original URL and raw payload so the user can retry it.

Primary implementation locations:

- Share intake: `ios/expo-sharing-extension/ShareIntoViewController.swift`
- Payload normalization and platform labels: `src/normalize.ts`
- URL fetching and extraction: `src/enrichment.ts`
- Social media URL discovery: `src/media.ts`
- Orchestration: `App.tsx`
- Persistence: `src/storage.ts`
- On-device video transcription: `src/transcription.ts`

## Common extraction foundation

Unless a platform section says otherwise, URL enrichment follows this common path:

- Upgrade `http` to `https`.
- Fetch the public URL on-device with a browser-like user agent, follow redirects, and apply a 15-second timeout.
- Require an HTML response and reject parsed pages over 5 MB.
- Parse HTML with `linkedom`.
- Run Defuddle 0.19.3 with asynchronous extractors and `includeReplies: true`.
- Use Defuddle's metadata, JSON-LD, readability scoring, cleanup, and site-specific adapters to isolate useful content.
- Convert the extracted HTML to Markdown with Turndown.
- Store title, author, description, site, publication date, language, main image, ordered images, Markdown, word count, extractor name, and optional engagement/media fields.
- Reject empty results and known interstitial/privacy-shell titles instead of treating them as successful content.

This is public-URL extraction. It succeeds only when the page, embed endpoint, oEmbed endpoint, or an adapter's public fallback exposes enough information.

## YouTube

### Recognition

`youtube.com`, its subdomains, and `youtu.be` are recognized. `/shorts/` is labeled **YouTube Short**, `/post/` is labeled **YouTube post**, and other paths are labeled **YouTube video**.

### Videos and Shorts

1. The app fetches the requested URL with the fixed `SOCS=CAI` consent cookie and an extra `ucbcb=1` query parameter.
2. Extraction deliberately keeps the original shared YouTube URL as its identity even if the HTTP request redirects to a consent page.
3. Defuddle's YouTube adapter reads inline player data and can call YouTube's undocumented InnerTube player endpoint.
4. When captions are available, the adapter selects a caption track, fetches YouTube's timed-text XML, and produces a timestamped transcript, including chapter grouping when available.
5. If the fetched page has only a generic consent/interstitial title, the app calls YouTube's public oEmbed endpoint for a better title, author, and thumbnail.
6. JSON-LD and inline data are also inspected for images and optional view, like, and comment counts.

For normal YouTube videos and Shorts, the transcript is normally obtained from YouTube captions through Defuddle. The app does not download a YouTube media stream for its native speech-transcription path.

### Community posts

Community posts have a custom parser before Defuddle. It searches YouTube's inline JSON for the renderer matching the `/post/<id>` value, then extracts:

- post text and links as Markdown;
- author and channel link;
- relative publication text;
- ordered single or carousel images;
- like and comment counts when present.

If the renderer cannot be found, the normal Defuddle and metadata fallback path is attempted. This remains dependent on undocumented YouTube page structures and endpoints, so failures are expected to fail softly while preserving the original URL.

### Session and cookie behavior

No YouTube login session is used. The hard-coded `SOCS=CAI` value only expresses a consent choice and cannot reveal subscriber-only, age-gated, private, or account-specific content.

## X / Twitter

### Recognition

Both `x.com` and `twitter.com` URLs are labeled **X post**.

### Extraction

1. The public post page is fetched and passed to Defuddle's X/Twitter adapter.
2. Defuddle extracts post or article text, author data, links, quoted content, images, and replies when exposed. Its adapter can fall back to public Twitter oEmbed or FxTwitter when the normal X page is only a JavaScript shell.
3. The app additionally parses the username and status ID and requests `https://api.fxtwitter.com/<username>/status/<id>`.
4. The FxTwitter response supplies photos, video thumbnails, engagement counts, duration, and video variants.
5. Only HTTPS MP4 variants hosted at `video.twimg.com` are accepted. The smallest valid variant is selected for lower-cost on-device processing.
6. When a video URL is found, the app downloads it and runs the native on-device speech transcription job. The transcript is appended to the already-saved post content.

### Session and cookie behavior

No X/Twitter cookie or login session is used. FxTwitter is a third-party public service and therefore adds availability, privacy, and trust dependencies beyond X itself.

## LinkedIn

### Recognition

`linkedin.com` and subdomains are recognized. `/pulse/` is labeled **LinkedIn article**; other LinkedIn URLs are labeled **LinkedIn post**. The `lnkd.in` short-link host is also recognized and is resolved by the normal redirect-following fetch.

### Posts and articles

1. The public URL is fetched with the common desktop browser headers.
2. Defuddle's LinkedIn adapter reads the rendered/server-delivered post article structure, preserving visible post text, links, images, quoted posts, and comments/replies when they exist in the returned HTML.
3. The app augments this with JSON-LD and inline counters for reactions, comments, reposts, and views when exposed.
4. A LinkedIn-specific check marks video posts and avoids treating LinkedIn's branded play-badge preview as an ordinary content image.

### Document carousels

For document posts, custom logic parses document metadata embedded in the page. When a manifest URL is present, it fetches the signed manifest and then:

- chooses an image manifest near 1024 px width;
- loads ordered slide images;
- loads a transcript manifest and writes extracted text under per-slide Markdown headings;
- preserves the transcribed document URL when supplied.

If a signed manifest has expired, the ordinary post and any cover images remain useful.

### Session and cookie behavior

No LinkedIn session is used. Public/server-rendered posts can work well, but login-gated posts, private posts, and content present only in an authenticated feed cannot be reproduced from the current URL fetch.

## Instagram

### Recognition

Instagram hosts are recognized. `/reel/` is labeled **Instagram Reel**; other URLs are labeled **Instagram post**.

### Extraction

1. The public page is fetched with a mobile Safari-like user agent.
2. Defuddle performs the baseline page extraction.
3. The app reads Open Graph and Twitter metadata for the post title, description, author, image, and publication details.
4. Instagram's formatted description is parsed into a cleaner caption, date, and any visible engagement counts.
5. Inline JSON is scanned for ordered `display_url` images and for view, like, and comment counts.
6. The app also fetches Instagram's public `/p/<id>/embed/` or `/reel/<id>/embed/` page. It scans both the original and embed HTML for direct video fields or `<video src>` elements and merges their images and counts.
7. If a direct Instagram CDN video URL is exposed, it is saved as media and sent to on-device speech transcription.

### Session and cookie behavior

No Instagram cookie is used. Private accounts, login walls, region/age gates, and media URLs not exposed to anonymous embed requests will prevent complete extraction. CDN URLs may also be signed and expire.

## Threads

### Recognition

`threads.net`, `threads.com`, and their supported subdomains are labeled **Threads post**.

### Extraction

1. The public post is fetched with a mobile Safari-like user agent.
2. Defuddle's Threads adapter provides the baseline post extraction.
3. The app reads Open Graph/Twitter metadata for author, caption, image, and title.
4. It also requests the equivalent `threads.net/<post-path>/embed` page.
5. Media URLs, ordered images, and any visible metadata from the page and embed are merged.
6. If a supported direct video URL is exposed, on-device speech transcription runs afterward.

Empty or privacy-shell results are rejected rather than stored as completed enrichment.

### Session and cookie behavior

No Threads or Meta session is used. Only information exposed by anonymous page and embed responses is available.

## TikTok

### Recognition

TikTok hosts, including `vm.tiktok.com` short links, are initially labeled **TikTok video**. Redirects are followed to obtain the canonical post URL.

### Extraction

1. The page is fetched with the mobile social user agent.
2. The original and canonical page HTML are scanned for direct media fields such as `video_url`, `playAddr`, `play_url`, `contentUrl`, and `media_url`.
3. For a canonical `/video/<id>` URL, the app also fetches `https://www.tiktok.com/embed/v2/<id>` and repeats media, image, and stats discovery there.
4. Inline JSON is inspected for video statistics and photo-mode image lists.
5. TikTok's public oEmbed endpoint supplies the caption, creator, and thumbnail.
6. A post with ordered images but no video URL is reclassified in its rich content as **TikTok post**; a video retains **TikTok** and its media URL.
7. Direct TikTok CDN video is downloaded for on-device speech transcription. Photo/carousel posts correctly remain `not_applicable` for transcription.

### Session and cookie behavior

No TikTok login cookie is used. The result depends on public oEmbed, page/embed HTML, and short-lived CDN URLs.

## Substack

### Recognition

Substack domains are recognized. `/note/` is labeled **Substack Note**; other paths are labeled **Substack article**.

### Extraction

There is no extra app-level Substack post-processing. The URL goes through Defuddle's Substack adapter, which prefers the rendered article body and can fall back to Substack's inline `window._preloads` data and `body_html`. The common pipeline then stores the article title, author, hero image, publication data, links, and Markdown body.

### Session and cookie behavior

No Substack session is used. Public posts and newsletters are extractable; paywalled or subscriber-only bodies are available only to the extent that the anonymous HTML exposes them.

## Reddit

### Recognition

`reddit.com`, its subdomains, and `redd.it` are labeled **Reddit post**.

### Extraction

Reddit uses the common fetch and Defuddle's Reddit-specific adapter. There is no additional Reddit API, media, or authentication logic in the app. The result can include the post body, author, links, and replies that are present in the anonymously returned document because Defuddle is called with replies enabled.

### Session and cookie behavior

No Reddit cookie or OAuth token is used. Login-gated, quarantined, mature, private-community, or app-only views may return an interstitial or incomplete content.

## Pinterest

### Recognition

`pinterest.com`, its subdomains, and `pin.it` are labeled **Pinterest pin**. Short links are followed.

### Extraction

Pinterest has a custom source label but no Pinterest-specific extraction branch in this application and no dedicated adapter in the installed Defuddle build. It therefore uses the generic HTML pipeline: public metadata, JSON-LD, readability extraction, and images available in the anonymous response.

### Session and cookie behavior

No Pinterest session is used. A login wall or client-only shell may leave only a title, preview image, or failed extraction.

## Other Defuddle-aware sites

The installed Defuddle build includes adapters for additional sites and content shapes, including Bluesky, Medium, GitHub, Hacker News, Mastodon, Wikipedia, Discourse, New York Times, LWN, Bilibili, ChatGPT, Claude, Gemini, Gmail, Grok, LeetCode, and C2 Wiki.

The app does not explicitly label most of these as first-class platforms. Their source label is generally the hostname, but Defuddle may still select a specialized extractor and return richer content. Authentication constraints still apply: merely having an adapter does not give the app access to a logged-in browser or another app's session. Some listed adapters are aimed at pasted/exported page shapes and may not be useful through an anonymous URL request.

## Facebook and other unrecognized social platforms

Facebook is not explicitly classified and has no custom extraction route in this project. A Facebook URL is treated as a generic website. The same is true for any other host that is not named above unless Defuddle recognizes it internally.

For public pages, generic Open Graph metadata might yield a title, description, and preview image. Posts behind login, privacy checks, or JavaScript-only shells will normally fail meaningful-content validation. There is no Facebook Graph API integration or authenticated Meta session.

## Generic websites and articles

Any valid HTTP(S) URL that does not match a named platform is labeled with its hostname and processed by the common Defuddle pipeline.

Expected output for a publicly readable article can include:

- canonical/resolved URL;
- title, author, site, language, and publication date;
- description and hero image;
- ordered inline images;
- headings, paragraphs, lists, links, and fenced code blocks converted to Markdown;
- word count and JSON-LD engagement data when a supported parser exposes it.

Redirects are followed. Non-HTML responses, HTTP errors, timeouts, oversized pages, empty extracts, cookie/privacy pages, and generic platform shells become failed enrichment while the originally shared URL remains saved.

This fetch occurs on the phone, not through a backend scraper. As a result, the phone's network location, DNS access, and connectivity affect the response. The current URL validation permits any HTTP(S) hostname; it does not explicitly block local-network or loopback destinations.

## Plain text, images, videos, PDFs, and other files

Shares without a web URL do not run URL enrichment.

- **Plain text:** stored as a local text item. URLs embedded in shared text are detected and can trigger normal URL enrichment.
- **Image:** stored with the resolved local attachment URI as its preview when available.
- **Video:** stored as a shared local media item, but the automatic social-video transcription path is driven by an enriched remote `mediaUrl`, not merely by every locally shared video.
- **PDF or file:** stored with raw and resolved attachment metadata and a local URI when Expo resolves it. The app does not currently parse PDF text or arbitrary file contents.

The raw and resolved share snapshots are retained with the saved item and can be included in JSON or Markdown exports.

## What could be added for authenticated content?

### Reusing cookies from the source app

Directly reading YouTube, X, LinkedIn, Instagram, or TikTok app cookies is not a viable iOS design. Each app is sandboxed, and its cookie/token storage is private. The share extension cannot inherit the source app's authenticated network context.

### Safari DOM preprocessing

An iOS Share Extension can declare a Safari JavaScript preprocessing file. When sharing specifically from Safari, Safari can run that script in the current page and pass selected rendered DOM/content to the extension. This could capture content already visible in Safari's authenticated tab, subject to extension configuration and content-script limitations.

The current Expo-generated extension does not implement Safari preprocessing. It would require a custom native extension change and would help only Safari shares, not shares originating from the YouTube, LinkedIn, X, or other native apps.

### Authenticated in-app browser

The app could provide its own browser/web view and let the user sign in there. Extraction could then use that browser's cookie jar or the rendered DOM. Those credentials would belong to this app's browser, not be copied from the platform's native app. This adds substantial security, privacy, App Store review, maintenance, and platform-terms considerations.

### Official APIs with OAuth

Where a platform offers an approved API for the required content, the app could ask the user to connect an account through OAuth and store scoped tokens securely in the iOS Keychain. This is the cleanest authenticated option, but availability, review requirements, rate limits, pricing, and accessible fields vary sharply by platform.

### Server-side enrichment

A backend worker could receive the saved public URL, run heavier tools such as a headless browser or `yt-dlp`, and update the item later. This would make enrichment continue after the app closes and allow more reliable retries. It would not automatically solve authentication: private content would still require explicit OAuth or separately managed credentials, and sending URLs/content off-device would change the app's privacy and security model.

## Current capability summary

| Source | First-class label | Extraction approach | Uses source login? | Later processing |
| --- | --- | --- | --- | --- |
| YouTube video/Short | Yes | Public HTML + Defuddle/InnerTube captions + oEmbed fallback | No | Caption transcript during enrichment |
| YouTube Community post | Yes | Custom inline-renderer parser | No | None unless future media support is added |
| X/Twitter | Yes | Defuddle + public FxTwitter augmentation | No | Native speech transcription for discovered video |
| LinkedIn | Yes | Defuddle rendered-DOM adapter + document manifests | No | Image caching; no background service |
| Instagram | Yes | Public page/embed metadata and media discovery | No | Native speech transcription for discovered video |
| Threads | Yes | Defuddle + public page/embed metadata and media discovery | No | Native speech transcription for discovered video |
| TikTok | Yes | Redirect resolution + oEmbed + embed/page JSON | No | Native speech transcription for video |
| Substack | Yes | Defuddle Substack adapter | No | Image caching |
| Reddit | Yes | Defuddle Reddit adapter | No | Image caching |
| Pinterest | Label only | Generic HTML extraction | No | Image caching |
| Facebook | No | Generic HTML extraction only | No | Usually limited by login/interstitials |
| Generic website/article | Hostname | Defuddle readability + metadata + Markdown conversion | No | Image caching |
| Text or attachment | Kind label | Preserve raw/resolved share payload | Not applicable | No URL enrichment without a URL |

## Practical interpretation

The current design is best understood as **capture first, enrich second**:

- Capture is reliable and local because it records exactly what iOS shared before doing network work.
- Enrichment is a best-effort anonymous re-fetch of the public URL, with custom public fallbacks for difficult platforms.
- Video transcription is a third, independent on-device step when a direct media URL is available.
- The architecture never assumes that a successful share grants access to the source app's authenticated content.

This separation is why a URL remains safely stored even when a platform changes its HTML, an embed endpoint fails, a signed media URL expires, the device goes offline, or content requires a login.
