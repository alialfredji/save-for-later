# Social Link Extractor — existing logic audit

Audit date: 2026-10-14. Source: `/Users/alialfredji/dev/projects/save-for-later`, HEAD `187c785` (`Fix Threads comment capture for current page data`). This is a planning audit of the working tree, not a migration or implementation. Pre-existing changes to README, phone-testing docs, mobile configuration/release scripts, package.json and mobile/plugins were left alone.

## Main finding

The useful extraction engine is already here. It is spread across plain JavaScript adapters in `mobile/lib/capture`, normalization in `mobile/lib/saved-item.mjs`, and server code in `api/src`. It can form a separate tool without bringing along Expo, saved-item collections, the mobile inbox, PostgreSQL or MCP.

Eight social adapters are wired into the capture pipeline: YouTube, Instagram, TikTok, LinkedIn, Threads, X (internally `twitter`), Reddit and Substack. Generic web extraction is an additional fallback. “Enabled” here means registered in source, not verified live or enabled through a user preference. `/v1/platforms` counts platforms already present in the database; it is not a capability registry.

The main gaps are browser-independent speech transcription, consistent availability reporting, complete export packaging, and fuller media/comment coverage. A promise to retrieve every field from every URL would exceed the current implementation.

## Where the logic lives

Paths below are relative to the repository root; line numbers refer to this audit's working tree.

| Responsibility | Source | Extraction decision |
| --- | --- | --- |
| Detect platform, identify URL, dispatch enrichment | `mobile/lib/capture/pipeline.mjs:45` | Copy the adapter dispatch ideas into a small server registry. Do not bring saved-item mutation callbacks into the new engine. YouTube is handled separately from the seven-entry adapter array. |
| YouTube | `mobile/lib/capture/youtube/index.mjs:706` | Reuse page/player parsing, oEmbed, caption parsing, community posts, chapters and linked-video relationships. |
| Instagram | `mobile/lib/capture/instagram/index.mjs:396` | Reuse public page and captioned embed parsing and richest-media merge. |
| TikTok | `mobile/lib/capture/tiktok/index.mjs:258` | Reuse public page/embed/oEmbed fallbacks, image/video metadata, subtitles. |
| LinkedIn | `mobile/lib/capture/linkedin/index.mjs:146`, `:359` | Reuse JSON-LD/meta parsing, public comments, document manifests/slides and document text. |
| Threads | `mobile/lib/capture/threads/index.mjs:246`, `:521` | Reuse public thread data, reply context, quoted items and public transcripts. |
| X | `mobile/lib/capture/twitter/index.mjs:606` | Reuse syndication/FxTwitter fallback, post/profile/article parsing, quoted-post relationships. FxTwitter is an external dependency. |
| Reddit bridge | `mobile/lib/capture/reddit/index.mjs:73` | Requires an injected `redditCapture` callback; it is not an independent fetcher. |
| Reddit server client | `api/src/capture/reddit/{client,feed,extract}.ts` | Reuse bounded public RSS/Atom parsing and oEmbed fallback with safe networking. |
| Substack | `mobile/lib/capture/substack/{index,urls,html}.mjs` | Reuse Note/article/chat URL identification, public API/page extraction, custom publication host handling and public-access boundaries. |
| Canonical normalization | `mobile/lib/saved-item.mjs:198` | Reuse field mapping, but preserve states/provenance and remove saved-item/history concerns. |
| Validated result contract | `api/src/contracts/saved-item.ts:78` | Use as a starting point for a smaller extraction result schema, not an unchanged saved-item schema. |
| Raw source sanitization | `mobile/lib/capture/raw-extraction.mjs:4` | Reuse and review `publicJson`; sanitization must cover the whole export, not just raw provider data. |
| Existing server bridge | `api/src/mobile-capture.ts:9` | Proof that these `.mjs` files can be imported on Node. Eliminate the cross-directory runtime import in a separate repo. |
| Save-first orchestration | `api/src/saved-items/from-link.ts:7`, `api/src/social/worker.ts:23` | Reference behavior only. These are coupled to PostgreSQL and saved-item jobs. |
| General websites | `api/src/web/{fetch,extract,medium}.ts` | Reuse safe fetching, Defuddle/HTML/JSON-LD metadata, readable text and image extraction. Audit Medium behavior separately if included. |
| Safe image/video fetch and storage | `api/src/media/download.ts:72`, `:95`, `:148`, `:200` | Reuse URL/IP checks, DNS pinning, redirect validation, byte limits, file signatures and bounded file writes. |
| Platform video extraction | `api/src/media/video-extractor.ts:63` | Reuse `yt-dlp` invocation, timeout, output-path validation and cleanup; add a subprocess egress boundary before public deployment. |
| Media job policy | `api/src/media/{candidates,worker,video-service}.ts` | Extract selection, retry and refresh rules. Replace database job storage with a small temporary-job service. |
| File serving | `api/src/routes/files.ts:34` | Reuse safe path resolution. Add attachment names, range support and job ownership checks. |
| Uploaded-audio ASR | `api/src/routes/transcriptions.ts:7` | Existing Groq Whisper request is reusable server logic. It accepts uploaded audio, not a social URL. |
| Mobile video ASR | `mobile/lib/video-transcription.js:140`, `video-transcription-worker.js` | Port orchestration only. Expo file APIs, Expo speech recognition and `mobile/modules/video-speech` do not run in a browser or Linux container. |
| Transcription job state | `mobile/lib/video-transcription-state.mjs` | Reuse per-video success/failure/retry concepts; decouple source-host assumptions from the new server downloader. |
| Browser image actions | `mobile/lib/note-image-actions.web.js:44`, `:48` | Reference single-image copying and sequential downloads. Current “all” behavior is multiple browser downloads, not a ZIP. |
| Browser video actions | `mobile/lib/note-video-actions.web.js:15`, `video-download-flow.mjs` | Reference status/polling UX. Avoid buffering a large video into a browser Blob in the new tool. |

## Platform capability matrix

This table describes implemented code paths, not a fresh live provider test. “Public” always means only what the response exposes. A media entry or thumbnail does not prove the original is downloadable.

| Platform | Content and assets currently extracted | Comments/conversation currently extracted | Transcript path now | Main limits / new work |
| --- | --- | --- | --- | --- |
| YouTube | Video/Short title, author, description, duration, thumbnail, some stats, chapters; community post text/images and linked video relations | Counts/context on some posts; no general comment-body collector | Public caption track with language and segments; caption failures are represented | Download through `yt-dlp`; missing captions need server ASR. Community linked-video transcripts belong to the linked video, not the root post. |
| Instagram | Public posts/Reels, carousel images/video URLs when exposed, metadata/profile variants and counts; page + embed fallback | Count only; no general comment-body collector | Public structured transcript if supplied; otherwise native media ASR path | Private/expired/login-only content unavailable; partial carousels and expiring URLs. Story/live URL recognition is not proof of successful extraction. |
| TikTok | Public video/photo/profile variants, caption, author, media and stats through page/embed/oEmbed | Count only; no general comment-body collector | Subtitle URL fetched if present; current parser flattens text | Preserve timing before offering SRT/VTT; signed CDN requests can fail. Server ASR needed for missing subtitles. |
| LinkedIn | Public post/article/profile-type data; images/video; document manifests, page images and public document text | Public JSON-LD comment sample | `root.transcript` if exposed; document text is separate from speech | Auth wall common; no complete comment pagination. Document enrichment reads up to 100 pages, while canonical media normalization keeps only 50. Do not silently lose slides. |
| Threads | Public post/profile/reply data, images/video/audio/quotes and context | Public thread context, including parent/sibling replies for a shared reply; bounded and partial | Public transcription data if exposed; otherwise native ASR path | No authenticated pagination. Keep parent context distinct from replies to the target post. |
| X | Public posts, photos/GIF/video variants, profile/article/quote data and statistics | Reply count and parent relation; no complete reply-body collection | No regular public subtitle path in this adapter; native ASR fallback | Uses syndication plus FxTwitter; deleted/protected/suspended posts can fail. Embedded quote assets need source attribution. |
| Reddit | Public RSS post content/images/links; title/author-only oEmbed fallback | RSS comment sample, always partial; reply relationships may be absent | No specific caption/transcript extraction | No complete gallery/video recovery. Existing video-download platform gate excludes Reddit. Server bridge needs explicit Reddit client injection. |
| Substack | Notes, public articles, images, embedded link metadata; recognized video/audio placeholders; limited public chat metadata | Counts and individual Note/chat context, not full article/Note discussion retrieval | Adapter reports not applicable; no video/podcast transcription pipeline | Video/podcast entries can lack source URLs. Existing video-download gate excludes Substack. Paid/private content and chat replies are not generally accessible. |
| General web | Readable text, title/description/author/date, canonical URL, JSON-LD, main images, outbound links; direct supported image/plain text resources | None generally | None generally | Not a universal social adapter; dynamic/login pages can be partial. Current article image discovery is bounded, not every site asset. |

Facebook, Pinterest, Bluesky and other platforms have no dedicated adapters in this audited pipeline. A generic page preview for such a link is not equivalent to platform support. Expose the eight adapters and web fallback explicitly in the new capability list.

## Important gaps to carry into the implementation

1. **Availability can be lost.** `commentsFrom` (`saved-item.mjs:87–145`) drops empty comment results and reads `provided.status`, while Threads emits `conversation.state`. A partial sample without a known count can consequently normalize as complete. The new result must preserve “unsupported”, “unavailable”, “partial”, and “complete with zero results”.
2. **Transcript absence is conflated with not applicable.** YouTube marks missing captions `not_applicable` even for a video; LinkedIn uses a similar state when public captions are absent. A video with no captions may still be transcribable. Derive ASR eligibility from accessible audio, not this legacy label.
3. **Root-to-media attachment needs care.** Existing normalization attaches a root transcript to the first video, or first media item if no video exists. Multi-video posts need explicit media IDs and separate transcripts, with an optional combined export.
4. **Some information disappears during normalization.** Preserve chapters, linked/quoted objects, document page text, original transcript source/language/timing and availability reasons. Preserve source order. Do not flatten these into a caption or discard them because the saved-item UI does not use them.
5. **Capture bounds must be visible.** Current canonical bounds are 50 media items, 500 comments and roughly 1 MiB of transcript data. Adapter-specific limits differ. Report captured/reported counts and truncation; “download all” means all retrieved assets, never all inaccessible source assets.
6. **Server orchestration is not portable unchanged.** The server worker's default options are empty. Reddit's adapter requires `redditCapture`; the new registry must wire the server client deliberately. Adapters also use inconsistent injected fetch names (`fetch`, `fetchImpl`, `substackFetchImpl`). Standardize one checked transport.
7. **Media and transcript recognition exceed delivery support.** `extractableVideoPlatforms` and `video-service.ts:66` allow only YouTube, Instagram, TikTok, LinkedIn, Threads and X. Substack and Reddit need actual public media resolution plus tests, not just two strings added to a Set.
8. **Existing web downloads are memory-heavy.** A video is fetched into a full Blob. Use same-origin streamed attachments, resume/range support and a single server ZIP for multi-file downloads on phones.
9. **Network safety varies.** The media and web clients have strong public-IP/DNS-pinning logic. Several mobile extractors use global fetch or their own redirect rules. Checking the initial URL is insufficient for all derived media, subtitles, custom hosts and redirects. `yt-dlp` fetches internally and does not inherit Node's DNS-pinning controls.
10. **Raw source data needs deliberate handling.** The raw sanitizer redacts sensitive-looking keys and URL query parameters; this is useful but not proof of whole-result redaction. Download resolvers may need signed URLs transiently. Keep those server-side; export stable source references and safe local asset IDs. No cookies, credentials, provider response headers or private HTML in ordinary exports.

## Proof collected this turn

- **107/107 passed**: existing mobile tests for YouTube, Instagram, TikTok, LinkedIn, Threads, X, Reddit, Substack, saved-item normalization, video-transcription state and video-download flow.
- **44/44 passed**: existing API tests `media`, `video-download`, `reddit-capture`, `public-fetch`, `web` and `contracts`.
- Runtime used: Node `v26.11.1`; API declares Node `>=22`. No installation or application source edits.
- These are targeted unit/fixture/route checks. No fresh external link extraction, authenticated account capture, ASR call, full production deployment or real phone download was performed.
- `docs/raw-extractions-live-run-2026-09-12.md` is historical: it predates the currently present Reddit/Substack adapters. Its statement that those adapters do not exist is stale relative to source.
- `docs/social-video-transcription-test-results.md` records earlier mixed native ASR results, including CDN failures and no-audio outcomes. Those are historical observations, not a current success guarantee.

## Hosting evidence

[GitHub documents Pages as static hosting](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages). It can serve a Vite build, but not the extraction service, filesystem jobs, `yt-dlp`, FFmpeg or secret-bearing ASR requests.

[shadcn/ui supports Vite](https://ui.shadcn.com/docs/installation/vite). [Astro islands](https://docs.astro.build/en/concepts/islands/) support React interactivity, but this tool is predominantly interactive state. A React app avoids adding an Astro layer solely to host that interface. This is a design judgment, not a claim that Astro cannot implement it.

The local mac13 skill describes Compose applications behind Caddy and Cloudflare Tunnel, with secrets stored on the server. This makes mac13 a suitable proposed host. Server reachability, capacity, hostname availability and installed dependencies were not checked in this planning turn.
