# Substack capture integration plan

## 1. Outcome

Add Substack as a supported social platform after the Supabase-to-Fastify
migration is complete and the canonical saved-item contract is stable.

The first release should save every supported Substack share immediately, then
extract the useful public metadata that is available without authentication:

- all accessible source-authored text;
- article title, description, publication, author, and publication time;
- ordered images and durable image copies;
- whether the item contains video or podcast audio, with basic media metadata;
- reactions, replies/comments, and restacks when explicitly reported;
- cited or attached links and their preview metadata;
- the immutable submitted URL, normalized canonical URL, and stable Substack ID.

The first release does **not** download video or audio, generate transcripts,
fetch complete conversations, bypass a paywall, or require a Substack account.
Transcript and conversation work can be added later without changing the root
capture model.

This plan follows:

- `docs/share-inbox-complete-capture-guide.md` for save-first and incremental
  capture behavior;
- `docs/social-item-normalization-plan.md` for the canonical payload and adapter
  contract;
- `docs/api-migration-plan.md` for the Fastify persistence, validation, and
  media-worker boundaries;
- `docs/generic-link-capture-plan.md` for server-side article fallback and safe
  arbitrary-URL fetching.

Do not begin implementation on the current legacy payload. Substack should be
the first adapter built only against the completed migrated contract.

## 2. Product decisions

### Initial scope

Support these source objects:

1. text Notes;
2. Notes containing one image;
3. Notes containing ordered image galleries;
4. Notes containing a cited publication post or another link;
5. video Notes, with video presence and metadata only;
6. publication articles;
7. publication articles with podcast audio, with audio presence and metadata
   only;
8. publication articles with video, with video presence and metadata only;
9. chat-thread links, with public thread metadata and an honest partial result
   when messages are not publicly available.

Profiles, publication home pages, feeds, recommendations, subscriber graphs,
and authenticated/private Notes or chats are out of scope.

### Meaning of metadata-only media capture

For images, metadata-only still includes archiving the image through the
existing Fastify media worker because remote image URLs can expire. For video
and audio it means recording a canonical media entry, duration, dimensions,
thumbnail, and presence when available, while not downloading the media or
running transcription.

Do not persist Substack transcript URLs, signed CDN query strings, Mux playback
IDs, cookies, or the provider response. A saved item's `canonical_url` remains
the durable way to return to the source.

### Engagement

Capture one engagement snapshot during enrichment. Do not add scheduled metric
refreshes in the first release.

Map only explicitly supplied numbers:

| Substack value | Canonical value |
| --- | --- |
| `reaction_count`, or the sum of reaction counts | `engagement.likes` |
| `children_count`, `comment_count`, or `child_comment_count` | `engagement.comments` |
| `restacks` | `engagement.reposts` |
| extraction time | `engagement.capturedAt` |

Missing means omitted, while an explicit zero remains zero. Do not infer views,
shares, quotes, or saves.

## 3. Contract prerequisite

Complete Phase 0 of `docs/api-migration-plan.md` before writing the adapter.
Substack must not introduce a second payload shape.

The generic-link plan already identifies that the canonical content contract
needs optional `title`, `description`, and `siteName` fields. Articles require
that extension. Add it before schema version 1 is frozen, or bump the payload
schema version once if migration has already frozen version 1.

Substack also needs a durable provider-independent content subtype. If the
migrated contract does not persist `identify().objectType`, add this minimal
optional field in the same contract change:

```json
{
  "content": {
    "kind": "note"
  }
}
```

Allowed initial values are `note`, `article`, and `chat_thread`. This is not a
new database enum and does not replace `item_type`; every supported Substack
capture still has `item_type = "social"` and `platform = "substack"`.

Use the existing canonical media shape. An audio entry denotes a real podcast
episode, not Substack's generated text-to-speech voiceover. A video article
gets one primary video entry; do not also create a duplicate audio entry for
audio extracted from that video.

## 4. URL identity and classification

`source_url` always preserves the exact submitted URL. `canonical_url` removes
known tracking parameters and uses the canonical URL returned by Substack when
available.

Use these identity forms:

| URL form | Classification | Stable `platform_item_id` |
| --- | --- | --- |
| `https://substack.com/@handle/note/c-<id>` | Note | `note:<id>` |
| `https://substack.com/@handle/note/p-<id>` | publication post shared from Notes | `post:<id>` |
| `https://<publication>.substack.com/p/<slug>` | article | `post:<numeric-id>` after extraction; null before it is known |
| `https://open.substack.com/pub/<publication>/p/<slug>` | article | `post:<numeric-id>` after extraction |
| `https://substack.com/home/post/p-<id>` | article/share redirect | `post:<id>` |
| `https://substack.com/chat/<channel-id>/post/<uuid>` | chat thread | `chat:<uuid>` |

The `c-` and `p-` prefixes are semantic. Never send a `p-` identifier to the
Note endpoint. The supplied `p-215218285` example renders a publication article
and paywall, so it must enter the article path even though `/note/` appears in
the shared URL.

Canonicalization rules:

- accept HTTPS only;
- reject credentials, custom ports, IP literals, and deceptive suffix hosts;
- lowercase hostnames and remove fragments;
- strip only known tracking keys such as `r`, `utm_source`, `utm_medium`,
  `utm_campaign`, and `utm_content` from the derived canonical URL;
- preserve any unknown query key until reviewed;
- accept `substack.com`, `www.substack.com`, `open.substack.com`, and valid
  `*.substack.com` publication hosts;
- treat a custom-domain canonical URL returned by a trusted Substack post
  response as metadata, not as permission for the mobile adapter to fetch that
  arbitrary host;
- route a directly shared custom-domain article through the Fastify generic
  link processor unless the page is safely verified as Substack.

`canHandle` must include negative tests for hosts such as
`substack.com.example.org`, `evilsubstack.com`, URLs with credentials, encoded
host tricks, and unsupported schemes.

## 5. Post-migration architecture

Keep the existing ownership split.

```text
iOS share/manual URL
  -> mobile local-first save
  -> shared mobile capture registry
  -> Substack adapter: identify + public structured extraction
  -> canonical validation
  -> Fastify saved-item update
  -> existing Fastify media worker archives canonical image candidates
```

The mobile app owns immediate appearance, platform detection, the Substack
adapter, enrichment state, and retry initiation. Fastify owns authentication,
canonical persistence and validation, durable image jobs, and safe generic-page
fallbacks. The UI reads only canonical fields.

Do not add a Substack-specific Fastify route merely to proxy public provider
JSON. If the migration later moves all social extraction server-side, move the
adapter as one module without changing its canonical output or tests.

Proposed implementation locations after migration:

```text
mobile/lib/capture/substack/
  index.mjs                 # canHandle, identify, extract
  urls.mjs                  # URL parsing and tracker-free canonicalization
  note.mjs                  # Note response mapping
  article.mjs               # publication post and body mapping
  html.mjs                  # inert, bounded HTML-to-text/image helpers
  fixtures/                 # sanitized deterministic provider fixtures

mobile/lib/substack.test.mjs
mobile/scripts/test-substack-links.mjs

api/src/contracts/saved-item.ts       # only the shared contract extension
api/test/fixtures/substack/            # canonical API contract fixtures
```

Register Substack once in the shared capture registry. Do not add
Substack-specific branches to `App.js`, local-first storage, synchronization,
the API routes, or shared renderers.

Keep the adapter contract:

```text
canHandle(url) -> boolean
identify(url) -> { platform, objectType, platformItemId, sourceUrl, canonicalUrl }
extract(identity, dependencies) -> canonical payload sections
```

The shipped mobile code should contain a small bounded HTTP client, not depend
on the Node-only research CLI used while preparing this plan.

## 6. Extraction strategy

Use the cheapest stable public source first. Every fallback may fill missing
fields but may not overwrite a stronger result.

### Notes

1. Parse the numeric `c-` ID locally.
2. Request the public Note JSON endpoint
   `https://substack.com/api/v1/reader/comment/<id>`.
3. Require the returned entity/comment ID to match the requested ID.
4. Map only reviewed fields into the canonical payload.
5. If the response shape is invalid, try bounded static page metadata.
6. Finish as `partial` with a stable issue if identity is valid but public
   content is unavailable.

Map a Note as follows:

- `comment.body` -> `content.text`;
- Note timestamp -> `content.createdAt`;
- language -> `content.language`;
- user ID, name, handle, profile URL, and avatar -> `author`;
- reaction, reply, and restack counts -> `engagement`;
- image attachments -> ordered image media entries;
- video attachments -> ordered video media entries containing stable local ID,
  dimensions, duration, and thumbnail when available;
- post/link attachments -> `links` with type, canonical URL, title,
  description, and cited selection when available;
- `ancestor_path` or returned parents -> a reply-target link or bounded comment
  relationship only when the relationship is unambiguous.

The Note body remains the root content. Do not replace an empty Note body with
the full cited article or duplicate the cited title into `content.text`.

### Publication articles

1. Parse the publication/subdomain and slug from standard or `open.substack.com`
   URLs without following an arbitrary redirect.
2. Request `https://<subdomain>.substack.com/api/v1/posts/<slug>`.
3. For numeric `p-` links without a slug, use bounded Substack page metadata or
   redirect resolution to discover the publication and slug. Validate each
   redirect and retain `post:<id>` throughout.
4. Validate that the returned slug/canonical URL describes the requested post.
5. Extract title, subtitle/description, publication name, byline, time,
   language, engagement, cover image, and media indicators.
6. Convert the inert `body_html` to conservative plain text or Markdown in
   natural reading order. Remove scripts, styles, forms, subscribe widgets,
   navigation, and repeated paywall chrome.
7. Collect meaningful cover and body images in document order, deduplicated
   without reordering.
8. Store ordinary outbound links as canonical `links`; do not fetch them.
9. If structured post extraction fails, enqueue the existing Fastify generic
   HTML extractor against the submitted URL rather than implementing another
   arbitrary-page fetcher on mobile.

For paywalled posts, store only the legitimately public preview. Mark the body
stage `partial` with `SUBSTACK_PAYWALLED`; do not treat a short public preview as
a complete article and do not attempt authenticated fallback.

### Podcast and video articles

For a real podcast post, create one audio media entry with a stable local media
ID, duration, episode image, and source URL only if the URL is safe and useful.
Do not fetch audio bytes or transcript/caption URLs.

For a post with a primary video upload, create one video media entry with
duration, dimensions, and thumbnail. Do not persist Mux IDs, signed playback
URLs, the extracted-audio duplicate, or transcript metadata.

Ignore generated article voiceover/TTS entries in the first release. Their
presence must not cause an ordinary article to be labeled as a podcast.

### Chat threads

Identify the channel ID and thread UUID locally and capture any public thread
title, author, publication, reply count, and canonical URL. Do not call an
authenticated chat endpoint or persist cookies.

The supplied chat example currently exposes thread-level metadata but no
message body to an anonymous fetch. That is a successful partial capture:

```text
metadata: complete or partial
body/conversation: not_applicable
issue: SUBSTACK_CHAT_AUTH_REQUIRED
retryable: false
```

If Substack later exposes useful public chat content, add it behind a new
fixture and adapter version. Do not silently change authenticated scope.

## 7. Canonical result examples

### Text Note

```json
{
  "item_type": "social",
  "platform": "substack",
  "platform_item_id": "note:321407111",
  "payload": {
    "schemaVersion": 1,
    "content": {
      "kind": "note",
      "text": "Deep breaths.\n\nYour readers are out there...",
      "createdAt": "2026-09-11T19:08:00.127Z",
      "language": "en"
    },
    "engagement": {
      "likes": 19,
      "comments": 3,
      "reposts": 0,
      "capturedAt": "<capture time>"
    }
  }
}
```

### Video Note without transcription

```json
{
  "content": { "kind": "note" },
  "media": [
    {
      "id": "substack-note-334702421-media-0",
      "type": "video",
      "width": 1080,
      "height": 1920,
      "durationSeconds": 57,
      "position": 0
    }
  ]
}
```

Omitting `transcript` is preferable to pretending transcription failed. If the
shared job model requires every stage, set the transcript stage to
`not_applicable` with reason `deferred_initial_scope` outside the payload.

## 8. Processing and failure semantics

Use the shared stages rather than a Substack-specific state machine:

```text
capture -> identify -> metadata -> body -> media_manifest -> media_cache
```

For this release:

- `transcript` -> `not_applicable: deferred_initial_scope` for video/audio;
- `conversation` -> `not_applicable: deferred_initial_scope` for Notes and
  articles;
- `conversation` -> `not_applicable: authentication_required` for gated chat.

An item is `complete` when its identity and all publicly accessible required
text/metadata for that object type were captured. It is `partial` when useful
data was saved but a paywall, public-data boundary, missing attachment metadata,
or known schema drift prevented a complete public result.

Use stable issue codes:

- `SUBSTACK_PUBLIC_DATA_UNAVAILABLE`;
- `SUBSTACK_PAYWALLED`;
- `SUBSTACK_CHAT_AUTH_REQUIRED`;
- `SUBSTACK_SCHEMA_CHANGED`;
- `SUBSTACK_MEDIA_METADATA_INCOMPLETE`;
- shared network codes for timeout, response-too-large, and invalid redirect.

Retry only network/transient errors. Paywalls and authentication requirements
are non-retryable until product scope changes. A media-cache failure must not
erase extracted text, engagement, or the media manifest.

## 9. Security and data minimization

- Use no Substack cookie or user token in the first release.
- Send requests only to the exact allowlisted endpoint hosts required by the
  selected extraction path.
- Apply a short timeout, response-byte limit, decompressed-byte limit, redirect
  limit, and request-count budget per item.
- Validate the first request and every redirect. Arbitrary pages are fetched
  only by the Fastify SSRF-safe transport.
- Parse HTML inertly; never execute page scripts or load page subresources.
- Allowlist image hosts before the existing media worker downloads an image,
  and retain its MIME/signature/size checks.
- Sanitize provider diagnostics recursively and cap them. Normal successful
  items must not persist raw provider JSON or page HTML.
- Never log bodies, signed media URLs, cookies, authorization headers,
  transcript URLs, or full provider responses.
- Bound body text, attachment count, link count, and image count using the
  shared canonical limits. Preserve order when truncating and record a partial
  issue.
- Verify returned IDs and expected response shape before accepting content to
  prevent mismatched or poisoned results.

The public endpoints used here are unofficial application endpoints and may
drift. Keep their field names inside `mobile/lib/capture/substack/` and expose
only canonical fields beyond that boundary.

## 10. Incremental implementation and test sequence

Each step lands only after its deterministic tests pass. Do not implement all
formats and debug them together.

### Step 0: freeze the contract

- Complete the API migration contract reconciliation.
- Add optional article content fields and the content subtype decision.
- Add a canonical Substack fixture that the API validator accepts.
- Verify processor updates cannot replace `annotation` or `tags`.

Exit: mobile and API agree on one payload schema version.

### Step 1: URL identity only

- Implement `canHandle` and `identify` for every URL form in section 4.
- Add tracker removal, stable IDs, deceptive-host cases, and custom-domain
  routing tests.
- Register Substack in the shared registry, but leave extraction behind a
  development flag if needed.

Exit: every sample is classified correctly without a network request.

### Step 2: text Note

- Add the sanitized fixture for `c-321407111`.
- Map body, author, timestamp, language, and engagement.
- Test absent fields versus explicit zeros.

Exit: the simplest Note produces a valid canonical payload.

### Step 3: image Note and gallery

- Add `c-334810553` as the single-image fixture.
- Add `c-333837840` as the ordered seven-image fixture.
- Verify IDs, order, dimensions, deduplication, partial image failure, and
  durable image candidate discovery.

Exit: one broken image cannot discard the rest of the Note.

### Step 4: cited and linked content

- Add `c-334145453` as the cited-post fixture.
- Add a true Note-with-external-link fixture when one is available.
- Map the cited post and selected excerpt to canonical `links` without copying
  the nested provider object or replacing the root Note.
- Test recursion is disabled for the initial release.

Exit: the Note and its referenced item remain distinct.

### Step 5: video Notes

- Add `c-334702421` and `c-313637692`.
- Verify video-only and text-plus-video forms.
- Assert that no video fetch or transcription request occurs.
- Verify dimensions, duration, ordering, and transcript
  `not_applicable` semantics.

Exit: video presence is useful without media processing.

### Step 6: normal article

- Add `39-substack-creators-best-advice` as the long-article fixture.
- Test title, description, author/byline, publication, date, language, full
  accessible text, engagement, cover/body image ordering, and outbound links.
- Add paywall and malformed-body fixtures.

Exit: long text is captured without UI truncation or provider JSON leakage.

### Step 7: post-share and paywall URL

- Add `p-215218285`.
- Assert it follows the article path, never the Note endpoint.
- Verify the stable numeric post ID survives slug discovery.
- Store only public preview text and finish `partial` when paywalled.

Exit: the ambiguous `/note/p-...` form is deterministic.

### Step 8: podcast and video articles

- Add `how-we-built-grok-bot-in-a-month` as the podcast fixture.
- Add `build-your-own-company-brain-the` as the primary-video fixture.
- Assert podcast audio and primary video are recognized separately.
- Assert TTS voiceovers, derived audio duplicates, playback IDs, signed
  transcript URLs, and transcript bodies do not enter the payload.

Exit: the app can say an article contains podcast/video media without
processing it.

### Step 9: chat metadata

- Add the supplied chat URL as a gated deterministic fixture.
- Verify channel/thread identity and available public metadata.
- Verify missing message content produces `partial`, not an empty successful
  conversation or a failed root capture.

Exit: chat shares remain saved and understandable without authentication.

### Step 10: lifecycle and hardening

- Test manual add and iOS share-extension ingestion.
- Assert the item appears before enrichment completes.
- Test repeated shares in one app session.
- Test restart recovery, stale running-job recovery, transient retry, and a
  later item proceeding after an earlier failure.
- Test API conflict/version behavior and preservation of user edits made while
  enrichment is running.
- Test response, attachment, image, link, redirect, time, and request limits.
- Run all platform regressions, API tests, mobile tests, lint, formatting, and
  Metro bundle verification.

Exit: Substack does not regress any existing platform or local-first behavior.

## 11. Deterministic fixture and live-test policy

CI uses sanitized checked-in fixtures only. Each fixture should contain the
smallest provider response that proves its shape; remove tracking data,
impression IDs, signed URL queries, unrelated publication configuration, and
personal viewer state.

The live script is a manual canary, not a CI dependency. Run the supplied links
one at a time and report a compact matrix containing:

- classification and stable ID;
- HTTP/extraction outcome;
- content character count;
- image/video/audio counts;
- engagement fields present;
- canonical validation result;
- processing state and issue codes.

The live script must never print full article/Note bodies or signed URLs. A live
failure does not update a fixture automatically; inspect the schema change,
sanitize a new fixture deliberately, update the adapter version, then rerun the
single failing format before continuing.

## 12. Acceptance matrix for the supplied links

These observations were verified on 2026-09-11 and should be frozen into
sanitized fixtures because public counts and availability will change.

| Example | Expected initial result |
| --- | --- |
| `@orelzilberman/note/c-321407111` | text Note; body, author, date, language, reactions, replies, and restacks |
| `@theaibreak/note/p-215218285` | article/post-share path; public title/body preview and paywall-aware partial result |
| `@hamadakram/note/c-334810553` | text Note with one ordered image |
| `@karozieminski/note/c-334145453` | Note with cited publication-post link and selected citation metadata |
| `@mdebaugh/note/c-334702421` | video-only Note; one video manifest entry, no transcript work |
| `@bryandelimata/note/c-313637692` | text-plus-video Note; text and one video manifest entry |
| `@marketersnotes/note/c-333837840` | text Note with seven ordered images |
| `/chat/7127686/post/370835cb-...` | chat identity and public header metadata; partial/auth-required body |
| `learngrowmonetize.../39-substack-creators-best-advice` | long article text, title/byline/publication, images, links, and engagement |
| `lenny/.../how-we-built-grok-bot-in-a-month` | article with podcast audio presence and duration; no audio/transcript fetch |
| `lenny/.../build-your-own-company-brain-the` | article with primary video presence, duration, dimensions, and thumbnail; no download/transcript |

For every row, also assert that the submitted URL remains unchanged, the
canonical URL is tracker-free, the payload validates, provider-only keys do not
escape the adapter, and the saved item appears immediately.

## 13. Release gate and later work

Release only when all deterministic steps pass, the live matrix has been run
successfully or its public-data limitations are documented, and an iPhone or
simulator confirms both manual-add and share-extension flows without refresh.

Defer these independently:

- video or podcast transcription;
- video/audio downloading;
- full Note replies and article comments;
- authenticated chat capture;
- linked-item recursive enrichment;
- scheduled engagement refresh;
- profile, publication, feed, and recommendation capture.

Each deferred capability should become its own processing stage or adapter
version. None should require recapturing or rewriting the original saved item.
