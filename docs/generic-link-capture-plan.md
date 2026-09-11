# Generic link capture plan

> **Migration context:** Any Supabase references compare against the former
> implementation. Current persistence uses the authenticated Fastify API and
> PostgreSQL.

Status: implementation plan for after the Fastify/PostgreSQL migration

This plan describes how Billow should save and process any public web link after
the migration in [`api-migration-plan.md`](./api-migration-plan.md) is complete.
It follows the canonical item contract in
[`social-item-normalization-plan.md`](./social-item-normalization-plan.md) and
the capture principles in
[`share-inbox-complete-capture-guide.md`](./share-inbox-complete-capture-guide.md).

The generic-link work must not expand or delay the current migration. During the
migration, the only requirement is that existing generic URLs are preserved and
normalized as `item_type = link`. Implementation starts after the Fastify API is
the verified production path and Supabase has been retired.

## 1. Decisions

1. Use the existing canonical `item_type` values:
   - `note` for a personal note without a source URL;
   - `social` for a URL handled by a supported social adapter;
   - `link` for every other valid public web URL.
2. Do not add `note_type`. `item_type` already owns this distinction.
3. Keep `platform` null for a generic link. A hostname or site name is not a
   social platform key.
4. Preserve `source_url` exactly as supplied. Store redirects and tracker-free
   normalization only in `canonical_url`.
5. Keep known social extraction in the existing mobile adapter boundary during
   and immediately after the migration.
6. Run generic web fetching and HTML extraction in Fastify. Arbitrary URL fetches
   do not belong in the React Native client.
7. Use the Fastify process and PostgreSQL already introduced by the migration.
   Do not add a Supabase Function, Redis, a second worker service, or an ORM.
8. Save first and extract afterward. A failed extraction must never lose the
   link or the user's annotation.
9. Do not store raw HTML by default. Store normalized facts and cleaned source
   text. Raw HTML can be reconsidered only with an explicit retention policy.
10. Do not recursively crawl ordinary links. Record discovered links in the
    canonical `payload.links` array.

## 2. Meaning of “any link”

Billow should accept and durably save every syntactically valid public HTTPS URL.
Extraction is best effort; acceptance is not conditional on extraction success.

Expected outcomes include:

| Input                                           | Initial behavior                                                                            |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Article or newsletter                           | Metadata, author when available, cleaned body, and meaningful images.                       |
| Product or tool page                            | Metadata, description, structured product facts when useful, and preview image.             |
| Hacker News or forum thread                     | Metadata and bounded cleaned visible text; structured comments require a later adapter.     |
| Ordinary website                                | Site metadata and the best useful main-page text.                                           |
| JavaScript-only page                            | Metadata or a visible partial result; no browser rendering in the first release.            |
| Login wall, paywall, CAPTCHA, or deleted page   | Saved URL plus a structured, visible processing issue.                                      |
| PDF, image, audio, or another non-HTML resource | Route by detected content type; preserve the link and mark unsupported extraction honestly. |

“Any link” does not promise that private, deleted, blocked, or client-rendered
content can always be extracted. It promises that the share is never discarded,
the useful public data is retained, and incomplete processing is visible and
retryable where appropriate.

## 3. Migration-aware architecture

```text
Expo mobile app
  1. classify URL
  2. save local placeholder immediately
  3. enqueue canonical create
          |
          | HTTPS + bearer token + Idempotency-Key
          v
Fastify API
  4. validate and persist item_type=link, process_status=pending
  5. in-process worker claims pending link
  6. securely fetch and extract
  7. update canonical fields and payload
  8. enqueue discovered images through the existing media archive
          |
          v
PostgreSQL 16 + local media archive
          |
          v
Mobile refresh receives complete, partial, or failed result
```

The saved item row is the initial durable queue. The first implementation does
not need a separate link-job table:

- claim `item_type = link` rows with `process_status = pending`;
- use a bounded batch and `for update skip locked`;
- change the claimed row to `processing`;
- store attempts and the latest attempt time in `payload.processing`;
- finish as `complete`, `partial`, or `failed`;
- reset stale `processing` rows to `pending` after a process restart;
- retry transient failures a small fixed number of times;
- expose an authenticated manual retry action for eligible failures.

If scheduling or concurrency later becomes complicated, introduce a small
internal job table then. It is not necessary for the first version.

## 4. Ownership boundaries

| Concern                                             | Owner                                |
| --------------------------------------------------- | ------------------------------------ |
| Immediate local appearance                          | Mobile local-first cache             |
| URL detection and social-versus-link classification | Mobile shared capture pipeline       |
| Immutable source URL and user annotation            | Canonical saved item                 |
| Known social provider parsing                       | Existing mobile social adapters      |
| Arbitrary URL fetching                              | Fastify web processor                |
| HTML metadata and body extraction                   | Fastify web processor                |
| Canonical validation and persistence                | Fastify API                          |
| Image archiving                                     | Existing Fastify media worker design |
| On-device speech recognition                        | Mobile                               |
| Groq transcription                                  | Fastify API                          |

Generic extraction is intentionally a server-side exception to the migration
plan's current mobile extraction ownership. It is provider-independent and needs
server-controlled SSRF protection, response limits, and retry behavior. The API
still does not parse TikTok, Instagram, YouTube, X, LinkedIn, or Threads response
shapes.

Background processing must update only processor-owned columns and payload
sections. It must never replace `annotation` or `tags`.

## 5. Canonical item representation

A new generic link begins as:

```json
{
  "item_type": "link",
  "platform": null,
  "source_url": "https://submitted.example/path?utm_source=share",
  "canonical_url": null,
  "platform_item_id": null,
  "process_status": "pending",
  "annotation": "Optional private note written by the user",
  "payload": {
    "schemaVersion": 1
  }
}
```

After extraction, the existing canonical sections remain authoritative:

- `payload.content.text` contains cleaned source-authored body text;
- `payload.author` contains an attributable person when one is actually known;
- `payload.media` contains ordered images using canonical media fields;
- `payload.links` contains discovered relationships and previews;
- `payload.processing` records processor version, attempts, and structured
  issues;
- the row's `process_status` remains authoritative and is not duplicated in the
  payload.

### Required contract decision after migration

The current canonical `content` contract flattens title, description, and body
into `content.text`. Generic pages need these values separately for reliable
presentation and reuse.

Before implementation, update the normalization plan and its fixtures with the
smallest provider-independent extension:

```json
{
  "content": {
    "title": "Page title",
    "description": "Page description",
    "text": "Cleaned body in natural reading order",
    "siteName": "Example",
    "createdAt": "2026-09-11T12:00:00Z",
    "language": "en"
  }
}
```

All fields remain optional. `content.text` continues to mean source-authored
content and never contains the user's annotation. `createdAt` means the source's
publication time, not Billow's save time.

Because this changes the payload contract, decide whether it is incorporated
before schema version 1 is frozen or introduced as schema version 2 after the
migration. Do not let the API, mobile app, and migration fixtures implement
different shapes.

Useful extraction provenance may be represented by a small optional addition to
`payload.processing`, for example `methods: ["opengraph", "jsonld",
"readability"]`. Provider-specific raw JSON must not enter the canonical payload.

## 6. URL routing

Classification order is important:

1. Parse the first intended URL while retaining all submitted text as evidence.
2. Reject unsupported schemes, credentials, and malformed URLs.
3. Ask each known social adapter whether it can handle the URL.
4. If one matches, create `item_type = social` and use that adapter.
5. Otherwise, create `item_type = link`, `platform = null`, and
   `process_status = pending`.

The generic handler is a catch-all and must always be registered last. A known
social URL must not silently degrade into a generic link merely because its
extraction failed. It stays `social` and records the platform failure.

Both manual entry and native share ingestion must use the same URL parser and
classification function. Plain text without a valid URL remains a personal
note.

## 7. Secure fetch pipeline

The web processor performs each step in this order:

1. Parse and validate `source_url`.
2. Allow HTTPS only in the first release.
3. Reject embedded credentials and non-default ports.
4. Resolve all A and AAAA records.
5. Reject loopback, private, link-local, multicast, reserved, unspecified, and
   cloud metadata destinations.
6. Use a transport that pins or otherwise constrains the validated destination
   so DNS rebinding cannot change it between validation and connection.
7. Request with no user cookies, authorization headers, or ambient credentials.
8. Follow redirects manually and repeat all validation on every hop.
9. Apply strict time, redirect, compressed-byte, decompressed-byte, and response
   limits.
10. Check declared content type and verify it against response bytes.
11. Stream into the limit and abort immediately when the limit is crossed.

Suggested initial limits:

| Limit              |            Default |
| ------------------ | -----------------: |
| Redirects          |                  5 |
| Request time       |         15 seconds |
| HTML response      |              5 MiB |
| Cleaned text       | 500,000 characters |
| DOM elements       |             50,000 |
| Images retained    |                 10 |
| Automatic attempts |                  2 |

These are configuration values with hard upper bounds, not per-request client
options. Logs contain item IDs, stages, durations, status codes, byte counts, and
stable issue codes, but never page bodies, bearer tokens, cookies, or signed URLs.

## 8. HTML extraction

The first implementation is deterministic and does not use an LLM.

1. Parse the bounded HTML without executing scripts or loading subresources.
2. Read the final URL, canonical link, document language, and favicon.
3. Extract standard metadata:
   - document title and meta description;
   - Open Graph properties;
   - Twitter Card properties;
   - relevant JSON-LD objects;
   - oEmbed discovery URL when it is safe and useful.
4. Run a Readability-style main-content extractor.
5. If it returns meaningful content, sanitize it and convert it to conservative
   plain text or Markdown.
6. Otherwise, try bounded semantic fallbacks in this order:
   - `<article>`;
   - `<main>`;
   - cleaned visible `<body>` text.
7. Remove scripts, styles, navigation, forms, cookie banners, headers, footers,
   hidden content, repeated whitespace, and obvious duplicate metadata.
8. Resolve useful relative image and link URLs against the final page URL.
9. Preserve meaningful images in document order using canonical media fields.
10. Record ordinary outbound links in `payload.links`; do not fetch them.

Precedence for each fact is:

```text
JSON-LD article data
→ Open Graph or explicit metadata
→ reader extraction
→ semantic DOM fallback
→ URL/hostname fallback
```

A weak fallback must not overwrite a stronger value. Missing fields are omitted,
not guessed.

Readability needs an inert DOM implementation and output sanitization. Pin exact
dependency versions in the API lockfile. If its CPU or memory profile exceeds the
Fastify container's measured budget, replace it with a smaller extractor rather
than creating a second service.

## 9. Non-HTML resources

Content-type dispatch belongs before HTML parsing:

- `text/html` and XHTML use the web extractor.
- A direct image becomes canonical media and can use the existing archive flow.
- Plain text can become `payload.content.text` within the response limit.
- PDF stores metadata and a structured `CONTENT_TYPE_UNSUPPORTED` issue in the
  first release; embedded-text extraction can be added later.
- Audio, video, and unknown binary content retain metadata and a structured issue
  until a deliberate handler exists.

Unsupported extraction is not equivalent to losing the link. Use `partial` when
useful metadata exists and `failed` only when no useful normalized source content
could be produced.

## 10. Large documents and chunking

Do not chunk raw HTML for model processing. First remove markup and clutter, then
chunk only the cleaned body if another feature requires it.

The first release stores bounded `payload.content.text` and does not persist
chunks. Rendering and ordinary reading do not need them.

If semantic search, embeddings, or summarization is added later, introduce a
separate derived table:

```text
saved_item_chunks
  saved_item_id
  content_hash
  position
  heading
  text
```

Split at heading and paragraph boundaries, targeting roughly 2,000–4,000
characters. Rebuild chunks only when the cleaned content hash changes. Chunks are
derived search data, not another source of truth.

## 11. Processing states and issues

Use the canonical row states exactly:

- `pending`: saved and waiting for the web processor;
- `processing`: claimed by the worker;
- `complete`: all applicable first-release stages succeeded;
- `partial`: useful content exists, but extraction is knowingly incomplete;
- `failed`: no useful normalized source content was obtained.

Store failures in `payload.processing.issues`, using stable codes such as:

```text
INVALID_URL
UNSAFE_DESTINATION
REDIRECT_LIMIT
FETCH_TIMEOUT
RESPONSE_TOO_LARGE
HTTP_404
HTTP_BLOCKED
LOGIN_REQUIRED
CONTENT_TYPE_UNSUPPORTED
CONTENT_NOT_FOUND
HTML_PARSE_FAILED
MEDIA_DOWNLOAD_FAILED
```

Each issue includes a canonical stage, diagnostic message, and `retryable`
boolean. Logic uses the code, never the message.

## 12. Linked pages and recursion

For the first release:

- process only the root generic link explicitly saved by the user;
- keep ordinary discovered URLs in `payload.links`;
- keep attached links found by social adapters as canonical link previews;
- do not automatically create additional saved items;
- do not crawl links found inside an article.

The capture guide's child-object model remains desirable, but the canonical
contract does not yet define saved-item parentage or ownership of automatically
created children. Add nested capture only after that relationship is specified
in the normalization plan. Its later limits should remain small: depth 2, at
most 10 children per item, and at most 25 items for one capture.

## 13. Mobile presentation

A link card needs only:

- extracted title, falling back to the hostname;
- site name or hostname;
- description or the first bounded body excerpt;
- archived preview image when available;
- a small pending, partial, or failed indication;
- the user's annotation, kept separate from captured content.

The detail view shows the cleaned body and an explicit “Open original” action.
HTML is never rendered directly in a WebView. A failed item remains useful as a
bookmark and exposes retry when the issue is retryable.

A page saved for visual-design inspiration may eventually need a screenshot.
That is a separate, isolated rendered-browser stage and is not part of the first
release.

## 14. Proposed implementation locations

After the migration has established `api/`, add:

```text
api/src/web/
  identify.ts       # generic URL and content-type identity
  fetch.ts          # SSRF-safe bounded fetch and redirects
  metadata.ts       # canonical, Open Graph, JSON-LD, and oEmbed discovery
  extract.ts        # reader extraction, sanitization, and DOM fallback
  normalize.ts      # canonical payload mapping
  worker.ts         # claims pending generic links
```

Extend existing files rather than creating parallel systems:

- the canonical saved-item contract validates the new optional content fields;
- the existing saved-item route accepts generic link creates;
- the existing Fastify process starts the small web worker beside the media
  worker;
- the existing media candidate discovery archives extracted images;
- the mobile capture registry adds one final generic-link classifier;
- the existing list and detail views render `item_type = link`.

The exact filenames may follow the final migrated repository, but the boundaries
should remain small and explicit.

## 15. Test plan

### Deterministic unit fixtures

- basic article with title, author, date, body, and image;
- Open Graph-only landing page;
- JSON-LD article and product page;
- relative canonical, image, and link URLs;
- Hacker News-style table or discussion markup;
- malformed but recoverable HTML;
- metadata-only and empty pages;
- login wall and paywall markers;
- unsupported content types;
- redirect chains and loops;
- declared and streamed oversized responses;
- IPv4, IPv6, encoded-host, redirect, and DNS-rebinding SSRF cases;
- sanitization of scripts, event attributes, credentials, and token-like data;
- title, description, and body precedence;
- duplicate images and links with stable ordering.

### Contract and lifecycle tests

- unknown HTTPS URL becomes `item_type = link` with `platform = null`;
- known platform URL remains `item_type = social`;
- personal text remains `item_type = note`;
- local save appears before network processing;
- replayed create remains idempotent;
- source URL never changes after redirects;
- pending work resumes after API restart;
- success, partial result, failure, and manual retry preserve annotation/tags;
- background extraction writes pass the canonical validator;
- provider-specific and raw HTML fields never escape into stored payloads;
- archived image paths are added without overwriting newer user edits.

### Live acceptance corpus

Maintain a small non-CI list of public URLs covering an article, publication,
product page, Hacker News thread, static website, JavaScript-heavy page, direct
image, redirect, 404, and login wall. Live failures inform fixtures; they do not
make deterministic CI depend on third-party availability.

## 16. Delivery phases after migration

### Phase 0: reconcile the contract

- Decide the structured content fields and schema version.
- Update the normalization plan first.
- Update shared validators and canonical fixtures.

Exit: mobile, API, database reads, and tests accept one link representation.

### Phase 1: classify and save every URL

- Add the final generic-link classifier on mobile.
- Save the immutable source URL and local placeholder.
- Persist through the existing offline queue and idempotent API create.
- Render pending and failed link placeholders.

Exit: no valid public HTTPS share is silently treated as plain text or discarded.

### Phase 2: static HTML extraction

- Add the safe fetcher and deterministic extractor to Fastify.
- Add the in-process pending-link worker.
- Normalize metadata, cleaned text, links, processing issues, and status.
- Add manual retry for retryable failures.

Exit: representative static articles, products, sites, and discussions produce
useful canonical link notes.

### Phase 3: durable images and hardening

- Feed extracted image candidates to the migrated media archive.
- Complete adversarial URL and response-limit testing.
- Add metrics for duration, bytes, outcomes, and issue codes.
- Run the live acceptance corpus from the deployed environment.

Exit: extracted images survive remote expiry and the fetch boundary passes the
security checklist.

### Phase 4: optional formats and rendering

Only after measured need:

- PDF text extraction;
- isolated rendered-browser fallback;
- screenshots for visual references;
- structured adapters for Hacker News or other high-value sites;
- content chunks, embeddings, and summaries;
- explicit child-item capture.

Each addition remains an independent stage and cannot make the root save fail.

## 17. Acceptance criteria

The first release is complete when:

- any valid public HTTPS URL is immediately saved as either `social` or `link`;
- unknown URLs no longer bypass the processing lifecycle;
- generic HTML is fetched only by the Fastify server through the safe transport;
- the original URL and user annotation cannot be lost;
- title, description, site name, cleaned body, author, date, images, and links are
  retained when available;
- extracted data uses the canonical provider-independent payload;
- partial and failed results are visible and retryable when appropriate;
- no raw page HTML, secrets, cookies, or authorization headers are persisted or
  logged;
- extraction survives API restarts and respects strict resource limits;
- social adapters and personal notes continue to behave as before;
- deterministic fixtures, API tests, mobile tests, lint, and formatting pass.

## 18. Decisions to make before implementation

1. Incorporate structured title/description/site fields into schema version 1,
   or add them in version 2 after migration?
2. What final limits should apply to HTML, cleaned text, images, and retries?
3. Does media downloading need to finish before a link becomes `complete`, or is
   it an independent background state?
4. Should repeated saves of the same canonical URL remain independent items?
5. How should a manually requested reprocess affect previously extracted text?
6. Is raw HTML ever worth retaining, and if so, for how long and in what isolated
   storage? The recommended default is never.
7. Which later capability provides the most value: PDF extraction, screenshots,
   rendered-browser fallback, or a structured Hacker News adapter?

Until these are decided, avoid uniqueness constraints, permanent raw-page
storage, and browser infrastructure.
