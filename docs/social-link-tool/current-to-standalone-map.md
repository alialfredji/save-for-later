# Social link extraction: current system and standalone architecture

Reviewed against the Save for Later checkout on 2026-10-22. This is a source-code review, not a fresh live test of the platforms. The standalone design below is a proposal, not functionality implemented by this document.

## 1. The product boundary

One link produces a structured extraction result, ordered media, downloadable files, and available transcripts. A web user and an MCP agent must be able to request the same operations. Saving links for later, collections, publishing, and image transformation are separate concerns.

An image-editing agent can download an extraction's images and pass them to its own image tool. A writing agent can obtain the transcript and combine it with the user's input. The extractor supplies source material; it does not need to implement those downstream tools.

There is already a separate local project at `/Users/alialfredji/dev/projects/social-link-extractor`, containing `web/`, `server/`, `shared/`, and deployment files. Its existence was verified during this review; its current behavior was not audited. Treat it as a reuse source, not a reason to start a second all-platform build.

### Agreed direction and the other conversation

The YouTube planning conversation was retrieved with `convos` (session `01a164fe-8656-74b1-9331-02f8cea5622b`) and its current plan was read at `/Users/alialfredji/dev/vibe-code/youtube-extractor/PLAN.md`. It specifies TypeScript throughout, React/Vite, shadcn/ui, npm workspaces, a Node backend, shared runtime contracts, and the official MCP TypeScript SDK. Its first tracer bullet covers YouTube videos, Shorts, Community images/carousels, captions, explicit media downloads, HTTP and MCP.

Use that YouTube project as the first implementation and this document as its broader capability roadmap. This update does not edit the other conversation's plan or claim its implementation is complete. Audit/reuse older code only as needed for each slice. Do not attempt all eight platforms before proving one end to end.

### Stack and UI requirement

| Layer | Decision |
| --- | --- |
| Language and workspace | TypeScript throughout; npm workspace with pinned compatible dependencies and a declared Node engine |
| Web | React + Vite + **shadcn/ui** components; use the installed shadcn skill and official `@shadcn` registry workflow |
| UI styling | Project-compatible Tailwind, shadcn semantic tokens and existing icon library; use the YouTube plan's Hallmark design direction without introducing a second design system |
| Backend | Node.js; retain the YouTube project's selected HTTP server. If not selected at scaffolding, Fastify is the proposed small server, reusing familiarity from Save for Later |
| Contracts | Shared runtime schemas with inferred TypeScript types; use Zod unless the first slice has already selected an equivalent |
| MCP | Official TypeScript SDK, Streamable HTTP `/mcp` on the same service; add a thin stdio bridge only for a client that requires it |
| Media | Direct HTTP downloader, yt-dlp, FFmpeg; bounded jobs and temporary files |
| Speech | Required Groq adapter using `whisper-large-v3-turbo`; optional local adapters behind the same small interface |
| Initial storage | Temporary result/job records and files with expiry; no database, Redis or saved-link library required |
| Hosting | Portable backend/frontend deployment, eventually on mac13 through its existing Caddy/tunnel setup; optional native host worker for Apple speech or accelerated local inference |

The UI remains one extraction workspace: input, result, expandable text with copy actions, ordered media previews, individual downloads and transcript controls. Use shadcn primitives for those controls rather than building another component system. Capability parity means the same data and meaningful actions, not MCP equivalents of clipboard buttons or expand/collapse.

## 2. How Save for Later works today

The metadata is not obtained solely from a link's Open Graph tags. Each platform adapter combines available page metadata, embedded structured data, public endpoints, and sometimes embed responses. Extracted image/video URLs are references, not downloaded files and not proof that the original is accessible.

```mermaid
flowchart TD
  UI[Expo web / mobile UI] --> P[Capture pipeline and platform adapter]
  P -->|web HTTP requests| Proxy[Backend public-fetch bridge]
  P -->|native default requests| Public[Public platform pages / endpoints]
  Proxy --> Public
  P --> Normalize[Normalize extraction and update saved item]
  Agent[Existing MCP client] --> Link[create_note_from_link]
  Link --> Queue[Saved item pending in PostgreSQL]
  Queue --> SW[Backend social worker]
  SW --> Shared[Imports the same capture pipeline from mobile/lib]
  Shared --> Public
  Shared --> Normalize
  Normalize --> DB[Saved items and bounded raw extraction data]
  DB --> Images[Server media worker: images and thumbnails]
  UI --> Request[Request video download and poll status]
  Request --> Video[Server direct URL download / yt-dlp + FFmpeg]
  DB --> Native[Native iOS pending-video worker]
  Native --> Speech[VideoSpeech / Apple SpeechTranscriber]
```

### Current ownership

| Responsibility | Location and behavior |
| --- | --- |
| Recognize platform, normalize URL, select adapter | `mobile/lib/capture/pipeline.mjs` and platform `index.mjs` files |
| Fetch and parse platform data | Shared JavaScript adapters under `mobile/lib/capture/`; called by both frontend and backend |
| Web capture network access | `mobile/App.js` supplies `fetchPublicCapture`; `mobile/lib/api.js` calls backend `/v1/public-fetch`, reconstructing a response for the frontend parser |
| Native capture network access | Adapters normally use their default fetch; Reddit uses an injected backend capture function |
| Backend extraction initiated from a link | `api/src/saved-items/from-link.ts` creates a pending item; `api/src/social/worker.ts` calls the shared capture pipeline |
| Backend reuse of mobile code | `api/src/mobile-capture.ts` dynamically imports capture and normalization modules from `mobile/lib/` |
| Canonical output | `mobile/lib/saved-item.mjs`; API validation in `api/src/contracts/saved-item.ts` |
| Raw source capture | `mobile/lib/capture/raw-extraction.mjs` and API raw-extraction contracts/storage |
| Image and thumbnail storage | `api/src/media/candidates.ts`, `worker.ts`, and `download.ts` |
| On-demand video storage | `api/src/media/video-service.ts`, `worker.ts`, and `video-extractor.ts` |
| Human video download | `NoteDetailScreen.js` requests preparation, polls, then calls the platform-specific save flow |
| Speech from social videos | `mobile/lib/video-transcription-worker.js`, `video-transcription.js`, and `mobile/modules/video-speech/ios/VideoSpeechModule.swift` |
| Cloud audio transcription | `api/src/routes/transcriptions.ts`; Groq upload endpoint, used for audio/dictation rather than an automatic social-video job |
| Existing agent access | `api/src/mcp.ts`: saved-item creation/search/read/retry, images, raw extraction, and other note actions |

Two concrete limitations matter when extracting this architecture:

1. The server social worker currently starts without an injected Reddit capture client, while the Reddit shared adapter requires `redditCapture`. The web/mobile path does supply it. A standalone server must wire this explicitly.
2. The native video URL allowlist covers Instagram, TikTok, LinkedIn, Threads, and X. It excludes YouTube, Reddit, and Substack. Its web module reports unavailable, and its native implementation requires iOS 26 with speech/model availability. A pending transcript in stored data does not prove a backend worker will complete it.

## 3. Data inventory and normalization

Fields below are optional when a provider omits them. A schema accepting a field does not mean every adapter obtains it. Missing counts must not become zero; a reported comment count is not a collection of comment bodies.

| Group | Data to expose |
| --- | --- |
| Identity | Input URL, resolved/canonical URL, platform, object type, platform item ID, capture timestamp |
| Content | Title, text/caption/body, description, site/publication name, publication date, language, kind |
| Author | Platform ID, display name, handle, profile URL, avatar, follower count when exposed |
| Engagement | Views, likes, score, comments, shares, reposts, quotes, saves when exposed; capture timestamp |
| Media, ordered | Stable extraction media ID, type, position, source URL, stored file reference, thumbnail, width, height, duration, alt text |
| Transcript, per media item | Availability, text, language, timed segments when actually available, origin/engine, processing state and errors |
| Comments/context | Captured comment bodies, authors, parent IDs, dates, likes, attached media; reported count, captured count, truncation/partial state |
| Related content | Quotes, parent/reply references, linked videos, outbound links, article content and document information where extracted |
| Provenance and jobs | Which source/method supplied data, adapter version, capture time, warnings, refresh state, download/transcription progress and failure reasons |

Today the canonical model supports most common groups, but rich adapter results are not a lossless export. Caption transcripts can be attached to a media item; native speech uses a separate top-level transcript/job structure. Chapters, document manifests, and relationship details need explicit retention if they are product features rather than relying on raw capture data.

Current API bounds include 50 media entries, 500 comments and a 1 MiB transcript limit. These are safety bounds, not completeness guarantees. LinkedIn document enrichment can inspect more pages than the canonical media limit retains. A new tool must explicitly report truncation or add bounded pagination, rather than claim every slide/image was returned.

## 4. Platform-by-platform extraction map

All adapter paths below are under `mobile/lib/capture/`. Each listed field is extracted only when exposed by the fetched response. Public endpoints and page layouts can fail or change independently.

### YouTube — `youtube/index.mjs`

- **Sources:** watch/Short/community page HTML and embedded player/initial JSON; YouTube player endpoint; oEmbed fallback; caption track URL.
- **Data:** video ID/type and canonical URL, title, description, author/channel information, publication date, language, duration, thumbnails, available view/like/comment counts, chapters. Community posts can supply text, images, and linked-video relationships.
- **Images:** thumbnails and community images become candidates for direct backend download. A video thumbnail is not a full video asset.
- **Video:** backend `yt-dlp` resolves the watch URL; FFmpeg merges/remuxes selected streams to MP4. No playlist download for a single video link.
- **Transcript now:** caption tracks yield text, language and timed segments. A community post has no root speech transcript; a linked video's transcript belongs to that linked video.
- **Standalone change:** add backend audio extraction and speech recognition when captions are missing. Current native fallback does not support YouTube.
- **Completeness:** no general YouTube comment-body collector; title/oEmbed fallback can succeed while full player/caption extraction fails.

### Instagram — `instagram/index.mjs`

- **Sources:** public page HTML/embedded JSON and captioned embed page; merges exposed sources.
- **Data:** post identity, caption/text, author/profile information, publication date, exposed likes/comments/views/followers, ordered carousel media, dimensions and accessibility text when present.
- **Images:** direct CDN image URLs; each carousel entry needs its own identity and download action.
- **Video:** direct exposed URL first; backend `yt-dlp` fallback for supported post/Reel links and selected carousel position.
- **Transcript now:** public structured transcript if supplied; otherwise eligible direct video URLs can enter the iOS speech worker.
- **Standalone change:** replace dependence on iOS with backend transcription; retain public transcript preference.
- **Completeness:** private/login-only posts, expired CDN URLs and partial carousels; no general comment-body collector. Recognizing a Story/live URL is not proof of support.

### TikTok — `tiktok/index.mjs`

- **Sources:** public page embedded state, embed/v2 and oEmbed fallback; public subtitle URL where exposed.
- **Data:** video/photo/profile identity, description/caption, author, date, language, available likes/shares/views/comment counts, video and photo entries with available dimensions/duration.
- **Images:** photo-post images and thumbnails through direct download.
- **Video:** direct CDN URL first, then backend `yt-dlp` fallback.
- **Transcript now:** fetches subtitles when provided, currently flattening them into text; otherwise eligible direct media can use native speech.
- **Standalone change:** preserve subtitle timing before advertising SRT/VTT; backend speech fallback for absent subtitles.
- **Completeness:** signed CDN URLs can fail or expire; comment counts do not include comment bodies.

### LinkedIn — `linkedin/index.mjs`

- **Sources:** public page metadata, JSON-LD, native-document configuration, and exposed public document resources.
- **Data:** post/article/profile-type content, author, date, available likes/comment/follower counts, images/video, document manifests/page images/public text and a JSON-LD comment sample.
- **Images:** exposed post images and document preview/page images through direct download; document text is distinct from speech transcription.
- **Video:** direct exposed media URL first; backend `yt-dlp` fallback.
- **Transcript now:** structured `root.transcript` if exposed, otherwise eligible direct media can use native speech.
- **Standalone change:** move speech fallback server-side; preserve document fields explicitly and report page/media truncation.
- **Completeness:** authentication walls and incomplete public comments/documents are common extraction limits.

### Threads — `threads/index.mjs`

- **Sources:** embedded public page JSON, including exposed thread/post structures.
- **Data:** post/profile identity, text, author, date/language, available likes/reposts/quotes/views/reply information, ordered images/video/audio, quoted posts and partial parent/sibling/reply context.
- **Images:** direct CDN URLs, preserving which post or quote owns each asset.
- **Video:** direct exposed media URL first; backend `yt-dlp` fallback.
- **Transcript now:** public transcription data/related transcript fields when exposed; otherwise eligible direct media can use native speech.
- **Standalone change:** use backend speech fallback and keep transcripts bound to the correct media/post.
- **Completeness:** public context is bounded; no authenticated reply pagination. Parent or sibling context must not be labeled as replies to the selected post.

### X / Twitter — `twitter/index.mjs`

- **Sources:** Twitter syndication response and FxTwitter public endpoints. FxTwitter is an external dependency, not the official authenticated X API.
- **Data:** post identity/text, author/profile fields and available followers, date/language, available likes/reposts/views/quotes/reply statistics, photos, GIF/video variants, quoted/parent references and public article content.
- **Images:** direct exposed URLs; preserve quote ownership and image alt text.
- **Video:** direct video variant first; backend `yt-dlp` fallback. Retain animated versus still-image identity for GIF-like assets.
- **Transcript now:** no regular public subtitle extractor in this adapter; eligible direct video can use native speech.
- **Standalone change:** backend audio-to-text fallback becomes the primary speech path.
- **Completeness:** no complete reply-body collection; protected/deleted/suspended content and provider outages can fail.

### Reddit — `reddit/index.mjs` plus `api/src/capture/reddit/`

- **Sources:** shared adapter calls injected backend capture; backend client uses public RSS, with oEmbed fallback.
- **Data:** canonical post identity, public title/body/author, exposed images/links, partial RSS comments/context. Fallback can be limited to title/author preview.
- **Images:** download discovered public image URLs. This does not guarantee complete gallery/original-image recovery.
- **Video now:** disabled by the application's supported-video-platform gate; no complete Reddit video resolution path.
- **Transcript now:** no dedicated captions or speech pipeline.
- **Standalone change:** explicitly inject the Reddit client into the backend extractor. Add and test Reddit video resolution/download and then feed resulting audio into the shared transcription service. Library support alone does not make this implemented.
- **Completeness:** partial RSS comments, incomplete relationship/media recovery and public access restrictions.

### Substack — `substack/index.mjs`, `html.mjs`, `urls.mjs`

- **Sources:** public HTML and publication post APIs; reader comment endpoint for supported Note identity; limited public chat information.
- **Data:** Notes/articles/chat identity where supported, public text, title/description, author/publication information, date/language, available likes/comments/reposts, images, links and recognized attachment metadata.
- **Images:** direct discovered image URLs through the shared backend downloader.
- **Video/audio now:** entries can be placeholders without usable source URLs; application video downloads are disabled for Substack.
- **Transcript now:** adapter reports not applicable; no podcast/video transcription pipeline.
- **Standalone change:** resolve actual public attachment/audio/video sources before claiming playback/download or speech support. Reuse the common media/transcription service once source resolution exists.
- **Completeness:** paid/private content and complete discussions/chat replies are not generally retrieved.

### Other websites

`api/src/web/extract.ts` provides readable page text, metadata, JSON-LD, selected images and links. Facebook, Pinterest, Bluesky and other sites have no dedicated adapters in this pipeline. A generic preview must be labeled as generic/partial rather than platform support.

## 5. Downloading and transcription are different pipelines

### What the tools actually do

| Tool | Responsibility | Does it produce speech text? |
| --- | --- | --- |
| Platform adapter | Resolve identity, fetch public sources, parse data and discover media/caption references | Only by retrieving a transcript/caption already exposed |
| Undici/Node HTTP downloader | Fetch and store a known image/video URL, validating redirects, size and file type | No |
| yt-dlp | Resolve a platform page into downloadable media streams and download them | Not speech recognition; it can retrieve captions where available, but the current app's main caption path is adapter-specific |
| FFmpeg | Merge/remux streams, extract audio, convert formats, split audio for upload | No |
| Apple SpeechTranscriber | Turn downloaded media's speech into text on supported iOS devices | Yes; current native social-video fallback |
| Groq Whisper `whisper-large-v3-turbo` | Turn uploaded audio into text | Yes; current backend route accepts audio uploads up to 25 MB, but does not resolve social URLs |

### Recommended shared backend sequence

1. Extract public data and discover media/caption references.
2. Return metadata quickly, including per-feature availability. Do not download every full video automatically.
3. On transcript request, prefer an available platform transcript/caption. Preserve its actual language/timing and provenance.
4. If missing, resolve an audio stream or download accessible media with yt-dlp/direct HTTP. The transcript job should not require a user to download a full video first when an audio-only source is available.
5. Use FFmpeg to obtain supported audio; split oversized/long audio into bounded chunks.
6. Send audio to the configured speech provider. Integrate Groq `whisper-large-v3-turbo` as a required provider; local providers are optional additions. Keep the provider key on the server.
7. Merge chunk results with corrected offsets if real timing was returned. Preserve partial failures; never invent word/segment timestamps.
8. Store a transcript result linked to the exact media ID, with method, language and capture time. Offer plain text first; offer SRT/VTT only when genuine timed segments exist.

Caption text and machine speech recognition can differ. Return which method produced the result and allow an explicit fresh speech-transcription request when useful.

### Speech providers: keep flexibility small

The service accepts an audio file and optional language, progress and cancellation inputs; each provider returns the same transcript shape with text, language, real segments if available, provider/model and errors. The HTTP and MCP layers do not depend on a particular provider. Use explicit dispatch to installed adapters; no provider-plugin framework is needed.

| Provider | Value | Cost and deployment boundary | Priority |
| --- | --- | --- | --- |
| **Groq Whisper Large v3 Turbo** | Straightforward cloud baseline, portable across operating systems | Published price checked 2026-10-22: **$0.04/audio hour**, with a 10-second minimum billed request. Free-tier quotas may suffice for small use but are not unlimited. Audio leaves the server. Current app route imposes 25 MB even where provider plans allow more | Required first integration |
| **whisper.cpp** | Local Whisper inference, cross-platform, optimized for Apple Silicon; CPU operation also available | No hosted per-minute API fee; requires downloaded model files, RAM, disk and compute. macOS Metal/Core ML acceleration needs a native host process; do not assume Apple's GPU acceleration inside Linux Docker | First local candidate after baseline |
| **Apple SpeechAnalyzer / SpeechTranscriber** | Reuse the same family of on-device speech technology used by the native iOS app | Native macOS 26+ helper with supported hardware, language assets and runtime availability checks. No per-minute speech API billing; platform-specific. The Expo/iOS module itself cannot simply be imported by Node or a Linux container | Focused mac13 feasibility check, then optional adapter |

Sources: [Groq speech-to-text pricing, formats and limits](https://console.groq.com/docs/speech-to-text), [whisper.cpp platforms and acceleration](https://github.com/ggml-org/whisper.cpp), [Apple SpeechAnalyzer model and file-transcription explanation](https://developer.apple.com/videos/play/wwdc2025/277/), [Apple SpeechTranscriber reference](https://developer.apple.com/documentation/speech/speechtranscriber). Prices and availability can change. No accuracy/speed winner is claimed without comparing representative files on the target host.

For initial configuration, support a deployment default such as `SPEECH_PROVIDER=groq` and a choice among installed/configured providers. Caption-first behavior applies regardless of that choice. Add per-request override only if needed, with the same setting in HTTP and MCP. Report configured/available/unavailable providers and reasons. A deployment configured for local-only must not silently upload audio to Groq after a local failure; cloud fallback must be explicitly enabled.

The mac13 hardware, installed macOS, model/language availability and unattended native execution have **not** been checked in this review. Prove a short local-file transcription under the actual service account before selecting Apple speech. If the web backend remains containerized, use one private host-native worker managed by launchd and reachable through the existing host-service pattern. It receives bounded jobs/files from the backend; it is not another public extraction API. Keep Groq as the portable option for GitHub users, and document local-model installation separately.

## 6. Recommended standalone architecture

```mermaid
flowchart TD
  Web[Web app: paste link / preview / select action] --> HTTP[HTTP API]
  Agent[MCP agent] --> MCP[MCP tools]
  HTTP --> Service[Shared extraction service]
  MCP --> Service
  Service --> Adapters[Platform adapters]
  Service --> Jobs[Bounded background jobs]
  Jobs --> Media[Direct HTTP / yt-dlp / FFmpeg]
  Jobs --> ASR[Speech provider]
  Adapters --> Results[Results and temporary files]
  Media --> Results
  ASR --> Results
  Results --> HTTP
  Results --> MCP
```

One backend can host HTTP, MCP and an in-process bounded job queue. Start with temporary job records and a local file directory with expiry. Persistent user history/accounts/collections are optional product features, not prerequisites. A separate queue service or microservices are unnecessary initially.

Follow the existing YouTube plan's workspace rather than creating a competing folder structure:

```text
apps/web/          React, Vite, shadcn input and result workspace
apps/server/       shared service, HTTP, MCP, jobs, files, speech adapters
packages/youtube/  framework-independent YouTube extraction module
packages/contracts/  runtime schemas and browser-safe public types
# Add another platform package only when that platform's slice begins.
```

The browser owns input, rendering, selections, playback, copy, progress and saving returned files. The backend owns platform fetching/parsing, URL refresh, original downloads, transcription and file preparation. Browser-based speech inference can be an optional later mode, but it would not provide parity for unattended agents and introduces model/device/browser constraints. It should not be the required path.

Serve stored media through backend file endpoints for reliable preview and downloads. Source URLs may expire or reject browser requests; keep a source URL, stored artifact and thumbnail separate. Preserve post order and ownership. Do not describe a thumbnail as the original image/video.

## 7. HTTP and MCP parity

Both transports must call the same service functions, enforce the same permissions/limits and return the same result IDs and states. MCP must not scrape the web UI or invoke another public transport internally.

| Service operation | Web behavior | Proposed MCP tool |
| --- | --- | --- |
| Inspect platform capabilities | Explain supported/missing actions before work | `get_capabilities` |
| Extract one URL | Paste link and load structured result | `extract_link` |
| Read result/job | Render current metadata and progress | `get_extraction` |
| Refresh extraction | Re-fetch expired sources, retaining previous useful result | `refresh_extraction` |
| Prepare selected media | Download one image/video or selected assets | `prepare_media` |
| Read transcript | Show existing transcript and its source | `get_transcript` |
| Request transcript job | Extract speech when needed; optional language/method | `transcribe_media` |
| Prepare export | Download all selected media plus JSON/transcript if requested | `prepare_export` |
| Read pending operation | Poll download/transcription/export progress | `get_job` |
| Cancel pending work | Stop an unnecessary long job | `cancel_job` |

These are a capability roadmap, not a requirement to create every tool before the first slice. The active YouTube plan names its initial tools `extract_youtube`, `get_extraction`, `download_asset`, `get_download`, `cancel_download`, and `read_asset`. Keep those working names and contracts for that slice; reconcile names once when adding multi-platform dispatch. Add explicit transcript operations with the speech slice, and selected/bulk export later. Do not create duplicate tools for the same operation merely because this roadmap uses broader names.

Existing Save for Later MCP exposes `create_note_from_link`, `get_note`, `get_note_image`, `get_raw_extractions` and retry/note actions, but no dedicated video-download or transcription job tool.

Return bounded structured metadata directly to agents. Return file descriptors containing media ID, MIME type, filename, size when known, and an accessible download URL or MCP resource. Do not return a server-only filesystem path as an agent download. Provide inline image content only when useful and within bounds; avoid video/base64 payloads in tool responses. File lifetime and authorization must be explicit, including how an agent downloads private files.

### What an agent actually receives

| Task | MCP result | What the client/agent does next |
| --- | --- | --- |
| Understand a post or video | Structured metadata and transcript text, bounded/paged for long content | Uses text directly in its reasoning/writing workflow |
| Look at one image | `read_asset` can return bounded MCP image content (base64 plus MIME type on the wire) and asset identity | A supporting multimodal client displays/passes the image to its model |
| Download original image(s) | File descriptor and authorized downloadable URL or supported resource reference | Client downloads the actual bytes to a local file or forwards them to a tool that accepts that URL |
| Download a video | Background job followed by file descriptor/URL; no giant base64 video in the tool message | Client fetches the file for editing or use by a video-capable tool |
| Modify media elsewhere | Same original file reference/download plus source identity | Agent supplies the input format required by its separate image/video tool |

MCP supports structured results, image content and resource links, but client support and downstream tool input formats vary. A model seeing an image is not proof that its image editor has received an editable local file. Downloading on the server is not downloading onto the user's computer. Verify both paths with the actual target agent client. If a tool requires a local path, that client must save the bytes locally; if it accepts a URL, it must be able to access the authorization method. Do not make arbitrary downstream tool integration a requirement of the extractor. See [official MCP tool-result formats](https://modelcontextprotocol.io/specification/2025-11-25/server/tools).

Example result shape (proposed):

```json
{
  "id": "extraction-id",
  "platform": "instagram",
  "status": "partial",
  "content": {},
  "author": {},
  "engagement": {},
  "media": [{
    "id": "media-id",
    "type": "video",
    "position": 0,
    "download": { "status": "not_requested" },
    "transcript": { "status": "not_requested" }
  }],
  "comments": { "status": "unavailable", "items": [] },
  "warnings": [],
  "provenance": []
}
```

Use independent feature states such as `available`, `not_requested`, `pending`, `running`, `complete`, `partial`, `unavailable`, `unsupported` and `failed`. Give unavailable/failed features a reason. A successful metadata fetch must not imply successful video/transcript extraction.

## 8. Safety and operating limits

- Authenticate both transports if the service is exposed. Keep provider secrets and platform credentials server-side.
- Retain current public-URL/DNS/redirect/file validation, byte/time limits and temporary-file cleanup. yt-dlp makes its own network requests, so Node's HTTP checks alone do not constrain subprocess network access; add a subprocess egress boundary before public deployment.
- Bound concurrent media/speech jobs, file retention, export size and transcription cost. Long operations return job IDs.
- Redact secrets and sensitive signed URLs from logs and durable browser history. Retain only what is needed to complete the job.
- Preserve stable extraction media IDs and invalidate/reconcile them explicitly when a refresh changes media. Transcription and download actions must target IDs rather than arbitrary caller-supplied download URLs.
- Treat login-required, deleted, unavailable, unsupported and temporarily failed content as distinct outcomes. Do not silently bypass access restrictions.

## 9. Implementation sequence and acceptance

Build vertical slices. Every slice includes the relevant module, shared service, HTTP, MCP, shadcn UI and one concrete end-to-end proof. Do not finish an entire backend, then an entire frontend, then add MCP at the end.

| Slice | Scope | Definition of done |
| --- | --- | --- |
| 0. Foundation | Follow the active YouTube plan: workspace, shared schemas, server, shadcn setup, checks | Both transports use the same validated contract; web/server launch; lint/typecheck/build baseline works |
| 1. YouTube tracer bullet | Video, Short, Community single-image/carousel; metadata, existing captions, previews, text copy, individual image/video downloads | Real web user and target MCP client obtain equivalent results and actual media bytes. Captionless state is explicit. Preserve this milestone's agreed scope |
| 2. Missing-caption speech | Required Groq adapter, audio resolution, FFmpeg preparation/chunking, job status, cancellation, per-media transcript | A captionless video yields a transcript through both HTTP and MCP with no phone or open browser required; failures retain metadata |
| 3. Local speech | First prove mac13 local-file feasibility; add one local provider, comparing whisper.cpp with Apple speech where supported | Same transcript contract from configured local provider; real service-account test, limits and cancellation; cloud upload remains an explicit choice |
| 4. Next platform | Choose one platform, for example Instagram, and add only the fields/media states it needs | Image-only, video and carousel cases work end to end on both interfaces; unsupported/private cases are clear |
| 5. Repeat and polish | Add remaining platforms individually; selected/bulk exports and hosted setup when needed | Each added platform passes the same extraction/media/transcript parity checks; README explains Groq and optional local setup |

Inspect the older standalone project only for reusable pieces needed by the current slice. Keep the extraction roadmap here; use the YouTube project's plan for its first implementation. Reddit/Substack video remains explicitly unsupported until their resolver slice is implemented and tested. YouTube need not exercise every future feature before moving forward.

Acceptance should include captioned and captionless video, image-only and mixed carousel posts, expired media refresh, blocked/private/deleted links, unavailable counts, partial comments, long-audio handling and cancellation. Verify a real external agent can retrieve protected artifacts, rather than only obtain a URL it cannot open.

## Source index

- Current shared pipeline: `mobile/lib/capture/pipeline.mjs`
- Platform adapters: `mobile/lib/capture/{youtube,instagram,tiktok,linkedin,threads,twitter,reddit,substack}/`
- Frontend orchestration/bridge: `mobile/App.js`, `mobile/lib/api.js`, `api/src/routes/public-fetch.ts`
- Backend extraction: `api/src/mobile-capture.ts`, `api/src/saved-items/from-link.ts`, `api/src/social/worker.ts`, `api/src/server.ts`
- Canonical contracts/normalization: `mobile/lib/saved-item.mjs`, `api/src/contracts/saved-item.ts`
- Raw capture: `mobile/lib/capture/raw-extraction.mjs`, `api/src/contracts/raw-extraction.ts`
- Downloads: `api/src/media/{candidates,download,worker,video-service,video-extractor}.ts`
- Human video action: `mobile/components/NoteDetailScreen.js`, `mobile/lib/video-download-flow.mjs`
- Native speech: `mobile/lib/video-transcription{,-state,-worker}.*`, `mobile/modules/video-speech/`
- Cloud speech: `api/src/routes/transcriptions.ts`
- Existing MCP: `api/src/mcp.ts`
- Earlier design/audit: `docs/social-link-tool/analysis.md`, `summary.md`, `plan.md`
