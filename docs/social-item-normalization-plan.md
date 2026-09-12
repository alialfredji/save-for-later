# Social item normalization plan

## Status and scope

This document defines the target data contract and a migration plan. It does not
authorize or implement a database migration.

The first implementation covers the currently supported social adapters:

- Instagram
- TikTok
- LinkedIn
- Threads
- Twitter/X
- YouTube

Substack, Reddit, Facebook, and future platforms must use the same contract, but
they are not part of the first migration. Existing records from a platform that
does not yet have a compliant adapter are treated as generic links.

## Principles

1. Store every item in `saved_items`.
2. Keep `item_type` separate from `platform`.
3. Make the database columns useful for filtering, routing, retries, and opening
   the original source.
4. Store one normalized payload shape. Provider-specific JSON must not leak into
   rendering code.
5. Keep user-authored text outside the processor-owned payload so enrichment can
   never overwrite it.
6. Missing or unsupported data stays absent. It must not be represented as zero.
7. Preserve the original URL and durable downloaded media paths.
8. Record partial and failed processing in a form that can be inspected and
   retried.
9. Do not persist an unbounded provider response. Extract the fields in this
   contract and retain only bounded, sanitized failure evidence when needed.

## `saved_items` columns

| Column | Type | Purpose |
| --- | --- | --- |
| `id` | `bigint` | Local database identity. |
| `user_id` | `uuid` | Owner; protected by row-level security. |
| `item_type` | `text` | `social`, `link`, or `note`. |
| `platform` | `text`, nullable | Social platform key such as `tiktok`; null for links and personal notes. |
| `source_url` | `text`, nullable | Immutable URL originally supplied by the user. Null for a personal note without a URL. |
| `canonical_url` | `text`, nullable | Resolved, tracker-free URL used for display and correlation. |
| `platform_item_id` | `text`, nullable | The platform's stable ID for the post, video, or item when one is available. |
| `process_status` | `text` | `pending`, `processing`, `complete`, `partial`, or `failed`. |
| `annotation` | `text` | All user-authored note text. |
| `payload` | `jsonb` | Processor-owned normalized data. |
| `tags` | `text[]` | User-managed tags. |
| `created_at` | `timestamptz` | Row creation time. |
| `updated_at` | `timestamptz` | Last row update time. |

Use checks for the bounded `item_type` and `process_status` values. Do not use a
database enum or fixed check constraint for `platform`; adding a platform should
not require changing a central list in PostgreSQL.

`platform_item_id` is clearer than `external_id`: it is the ID assigned by the
social platform. It is useful for correlating shortened and canonical URLs,
retrying extraction, and recognizing the same source item. It remains nullable.
Do not add a uniqueness constraint until the product explicitly decides whether
saving the same source twice creates two notes or updates one note.

Useful non-unique indexes for the first migration are:

- `(user_id, item_type, updated_at desc)`
- `(user_id, platform, updated_at desc)`
- `(user_id, platform, platform_item_id)` where `platform_item_id is not null`
- `(user_id, canonical_url)` where `canonical_url is not null`
- `(user_id, process_status)`

## User-authored text

`annotation` is the only user-authored text field.

| Item type | Meaning of `annotation` | Meaning of `payload.content.text` |
| --- | --- | --- |
| `note` | The personal note itself. | Absent. |
| `social` | The user's private notes about the social item. | Captured source content. |
| `link` | The user's private notes about the link. | Extracted source content when available. |

A new personal note therefore starts with an empty normalized payload, for
example `{ "schemaVersion": 1 }`. It must not duplicate its text inside the
payload.

The processor owns `payload`, `process_status`, canonical source fields, and
media download results. The user owns `annotation` and `tags`. Background work
must never replace user-owned fields.

## Canonical payload

Empty optional sections may be omitted. A present numeric zero means the source
explicitly reported zero.

```json
{
  "schemaVersion": 1,
  "content": {
    "title": "Source title when known",
    "description": "Source description when known",
    "text": "Source content in natural reading order",
    "siteName": "Source site when known",
    "createdAt": "2026-09-11T12:00:00Z",
    "language": "en"
  },
  "author": {
    "platformId": "provider-author-id",
    "name": "Creator name",
    "handle": "@creator",
    "profileUrl": "https://example.com/creator",
    "avatar": {
      "sourceUrl": "https://remote/avatar.jpg",
      "storagePath": "authors/platform/id/avatar.jpg"
    }
  },
  "engagement": {
    "views": 100,
    "likes": 20,
    "comments": 4,
    "shares": 2,
    "reposts": null,
    "quotes": null,
    "saves": null,
    "capturedAt": "2026-09-11T12:05:00Z"
  },
  "media": [
    {
      "id": "stable-local-media-id",
      "type": "video",
      "sourceUrl": "https://remote/video.mp4",
      "storagePath": "social/platform/item/video-01.mp4",
      "thumbnailSourceUrl": "https://remote/thumbnail.jpg",
      "thumbnailStoragePath": "social/platform/item/video-01.jpg",
      "width": 1080,
      "height": 1920,
      "durationSeconds": 31,
      "altText": null,
      "position": 0,
      "transcript": {
        "status": "complete",
        "text": "Transcript text",
        "language": "en",
        "segments": []
      }
    }
  ],
  "comments": {
    "status": "partial",
    "capturedCount": 10,
    "reportedCount": 34,
    "truncated": true,
    "items": [
      {
        "id": "provider-comment-id",
        "parentId": null,
        "author": {
          "platformId": null,
          "name": "Comment author",
          "handle": null,
          "profileUrl": null
        },
        "text": "Comment text",
        "createdAt": null,
        "likes": 3,
        "position": 0
      }
    ]
  },
  "links": [
    {
      "type": "mentioned",
      "url": "https://example.com/article",
      "title": "Linked page title",
      "description": "Optional preview"
    }
  ],
  "processing": {
    "processorVersion": 1,
    "attempts": 1,
    "lastAttemptAt": "2026-09-11T12:05:00Z",
    "issues": [
      {
        "stage": "comments",
        "code": "PUBLIC_DATA_LIMITED",
        "message": "Only a subset of public comments was available.",
        "retryable": false
      }
    ]
  }
}
```

### Content text

For new captures, `content.title` and `content.description` retain those facts
separately. `content.text` contains the source-authored body or caption in
natural reading order. The optional `siteName` identifies a site, while
`createdAt` remains the source's publication time. This additive schema version
1 extension is compatible with already stored version 1 rows; old flattened
`content.text` values remain readable without rewriting historical captures.

The field contains source-authored content only. It never contains the user's
`annotation`.

### Engagement

Every adapter maps to the same optional keys:

| Canonical key | Examples of provider fields |
| --- | --- |
| `views` | TikTok `playCount`, Twitter `views`, YouTube `viewCount` |
| `likes` | TikTok `diggCount`, LinkedIn `LikeAction`, platform `likes` |
| `score` | Ranked or voted platform score, including Reddit; may be negative and is never a like count. |
| `comments` | TikTok `commentCount`, LinkedIn `CommentAction`, Threads `replies` |
| `shares` | TikTok `shareCount`, explicit platform shares |
| `reposts` | Twitter retweets, Threads reposts |
| `quotes` | Twitter or Threads quote count |
| `saves` | TikTok `collectCount`, Twitter bookmarks |

Do not add provider-specific keys to `engagement`. Do not combine shares,
reposts, and quotes. Always include `capturedAt` when any metric is present,
because engagement values are snapshots.

### Media and transcripts

Use one ordered `media` array for images, videos, GIFs, and thumbnails. Rendering
filters by `type`; the database does not need separate image and video shapes.

Keep both the provider URL and durable object path. Rendering prefers the
downloaded object when `storagePath` is present. A failed download must not erase
`sourceUrl`.

A transcript belongs to its corresponding video. This supports mixed carousels
and multiple videos without adding parallel arrays or ambiguous indexes. An
adapter can initially return a video with a pending transcript, and a later
processor can update only that media entry.

### Comments

Store comments as a flat ordered list. `parentId` represents threading without a
recursive JSON structure.

`status`, counts, and `truncated` are required whenever `comments` is present.
The UI must not imply completeness when an API or public page exposes only a
sample. Unsupported comments are omitted; they are not an empty complete list.

The current adapters provide different levels of coverage:

- Threads has bounded public conversation context.
- LinkedIn has a limited public comment sample and document-page relations.
- Twitter currently has reply and quote references, not a captured comment
  thread. Those references belong in `links` until comment bodies are extracted.

### Links and relationships

Use `links` for related source items and previews that do not fit comments or
media. Examples include quoted posts, reply targets, linked articles, and a
TikTok sound. Keep `type`, `url`, and human-readable metadata; do not carry an
entire nested provider response.

## Processing model

`process_status` is the authoritative, queryable status. Do not duplicate it in
the payload.

| Status | Definition |
| --- | --- |
| `pending` | Saved durably and waiting for processing. |
| `processing` | At least one processing stage is running. |
| `complete` | All applicable supported stages succeeded. |
| `partial` | Useful content exists, but an applicable stage failed or returned known incomplete data. |
| `failed` | No useful normalized source content could be produced. |

An unsupported stage is not a failure. A known bounded result, such as 6 of 20
public replies, is partial. Store explanations as structured
`payload.processing.issues`; avoid using generic warning strings as status.

Recommended issue stages are `identity`, `source`, `content`, `author`, `media`,
`media_download`, `transcript`, `comments`, and `links`.

Issue codes must be stable and machine-readable. Messages are diagnostic text,
not logic inputs. Examples include `HTTP_404`, `LOGIN_REQUIRED`,
`PUBLIC_DATA_LIMITED`, `MEDIA_DOWNLOAD_FAILED`, and `TRANSCRIPT_UNAVAILABLE`.

## Adapter contract

Each platform adapter has exactly three responsibilities:

```text
canHandle(url) -> boolean
identify(url) -> platform identity
extract(identity, dependencies) -> normalized payload sections
```

`identify` returns:

```json
{
  "platform": "platform-key",
  "objectType": "post",
  "platformItemId": "stable-provider-id-or-null",
  "sourceUrl": "the supplied URL",
  "canonicalUrl": "the normalized URL"
}
```

`extract` returns only canonical payload sections. It must not return database
columns, user-owned fields, or arbitrary provider JSON. The shared pipeline owns
status transitions, persistence, retries, processor metadata, media downloading,
and final validation.

Adapters may use provider-specific helpers internally. Provider field names stop
at the adapter boundary.

## Adding a new social platform

A platform is considered supported only after completing all of these steps.

### 1. Define identity and URL boundaries

- Choose one lowercase platform key.
- List the exact trusted hosts and supported URL forms.
- Define object types and how `platformItemId` is obtained.
- Define canonicalization and tracker removal.
- Bound redirects and reject credentials, custom ports, loopback, private, and
  link-local destinations.

### 2. Write the mapping before the extractor

Document the provider-to-canonical mapping for:

- source text and ordering
- author
- engagement
- media and ordering
- transcripts
- comments and completeness
- links and relationships
- timestamps
- known unavailable data

If a provider field does not map to a canonical field and is not required for a
diagnostic issue, do not persist it.

### 3. Implement the adapter

- Keep platform code in `mobile/lib/capture/<platform>/index.mjs`.
- Implement `canHandle`, `identify`, and `extract`.
- Return the canonical contract directly.
- Sanitize and bound every network response.
- Never persist cookies, tokens, authorization headers, session identifiers, or
  unreviewed query parameters.

### 4. Register it once

Add one entry to the shared adapter registry. The UI, persistence layer, and
processing pipeline must not add platform-specific branches.

Platform display names, icons, colors, and URL hosts belong in registry metadata,
not in conditionals spread through the application.

### 5. Add contract tests

Every platform needs fixtures and tests for:

- supported and deceptive URLs
- canonical URL and `platformItemId`
- source text normalization without duplication
- absent versus explicit-zero engagement
- ordered mixed media
- transcript ownership by video
- comment completeness and parent relationships
- partial and failed processing
- sanitized diagnostic evidence
- bounded redirects, response sizes, and request counts
- validation that no provider-specific keys escape the adapter

Add a live test script for representative public URLs, but keep deterministic
fixtures as the required CI path.

### 6. Document limitations

Record whether the platform requires authentication, which content types are
supported, whether media URLs expire, how complete comments are, and which
fields are commonly unavailable. Limitations must map to a structured processing
issue when they affect an individual item.

### 7. Mark it supported

Only after contract tests pass should the platform registry classify matching
URLs as `item_type = social`. Until then, they remain `item_type = link`, even if
their hostname is recognized.

## Current-platform mapping plan

| Platform | Main mapping work |
| --- | --- |
| Instagram | Combine title/body into text; map author when available; retain ordered image/video carousel; map likes/comments; make missing public metadata explicit. |
| TikTok | Map item/oEmbed text; normalize metric aliases; retain ordered video/photo media; map sound into links; attach subtitles to the video. |
| LinkedIn | Combine headline/body; map author, timestamps, keywords into source text where appropriate; convert public comments; represent document pages as media or links; normalize action metrics. |
| Threads | Map root text and author; normalize engagement; convert bounded conversation items to comments; retain reported/captured counts and truncation. |
| Twitter/X | Map post or note-tweet text; normalize engagement; convert quoted/replied-to items to links; retain community-note text when public; attach available media. |
| YouTube | Combine title and description; map channel as author; normalize views/likes; attach captions and chapters to the video; keep Community posts as text/media without a transcript. |

## Migration strategy

The migration is additive first and destructive only after verification.

### Phase 0: contract and fixtures

1. Add runtime validation for database columns and normalized payloads.
2. Add shared adapter contract tests.
3. Capture representative legacy payload fixtures for all six current platforms,
   generic links, and personal notes.
4. Decide repeated-save behavior before adding any uniqueness constraint.

### Phase 1: additive database migration

1. Add nullable `item_type`, `platform`, `source_url`, `canonical_url`,
   `platform_item_id`, and `process_status` columns.
2. Add `annotation text not null default ''`.
3. Add check constraints as `not valid` while legacy rows exist.
4. Add the non-unique indexes listed above.
5. Keep existing reads and writes working.

### Phase 2: deterministic backfill

Write a restartable migration command that transforms rows in small batches and
records counts before and after each pass.

1. Move existing personal-note `payload.text` into `annotation` and remove it
   from the normalized payload candidate.
2. Classify the six currently supported platforms as `social`.
3. Classify other URLs, including not-yet-supported Substack and Reddit records,
   as `link`.
4. Derive `source_url`, `canonical_url`, and `platform_item_id` from existing
   identity and capture fields without dropping the original URL.
5. Retain legacy flattened text where already stored; new captures separate title,
   description, and body in the optional `content` fields.
6. Normalize engagement aliases.
7. Normalize media and attach transcripts to their video.
8. Convert Threads conversation items and LinkedIn comment relations to the
   canonical comments shape.
9. Convert quote, reply, sound, and linked-page relations to `links`.
10. Convert enrichment jobs and warnings into `process_status` and structured
    issues.

Take a database backup before backfill. Do not delete legacy payload keys during
this phase.

### Phase 3: new writes

1. Change every current adapter to return canonical sections directly.
2. Have the shared pipeline validate and persist the new columns and payload.
3. Update local-first and cloud synchronization actions to include the new
   columns.
4. Ensure processor updates preserve `annotation` and `tags`.
5. Stop producing legacy keys for new rows.

### Phase 4: compatible reads and UI

1. Add a single item presentation function based on `item_type` and the canonical
   payload.
2. Temporarily fall back to legacy payloads only for rows not yet backfilled.
3. Implement conditional Overview, Media, Transcript, Comments, and My notes
   sections.
4. Display processing details only for partial or failed items.
5. Search personal notes from `annotation`; search captured items from both
   `annotation` and `payload.content.text`, including comments and transcripts.

### Phase 5: verify and enforce

Verify at minimum:

- total row count is unchanged
- every prior URL is present in `source_url`
- every personal-note text value is present in `annotation`
- every supported social row has `platform`
- every engagement value maps without turning missing values into zero
- media order and source URLs are preserved
- transcript text totals are unchanged
- comment captured/reported counts are preserved
- failed rows retain a useful issue code and message
- all local and cloud synchronization tests pass

After verification, validate constraints and switch off legacy read fallbacks.

### Phase 6: remove legacy data

Only after a release has used canonical reads successfully:

1. Take another backup.
2. Remove superseded provider-shaped and legacy payload keys.
3. Keep only canonical data and bounded diagnostic evidence.
4. Increment `schemaVersion` only when the payload contract changes, not when an
   extractor implementation changes.

## UI direction

Show sections only when data exists:

1. **Overview:** author, platform, source date, engagement, source text, original
   link, and partial/failed indicator.
2. **Media:** ordered locally stored or remote fallback images and videos.
3. **Transcript:** video selector, transcript text, and timestamps when present.
4. **Comments:** captured/reported count, completeness label, and threaded display
   using `parentId`.
5. **My notes:** editable `annotation` owned only by the user.

For `item_type = note`, open directly into the user-owned note editor. There is
no captured-content section and no payload text to keep synchronized.

## Resolved implementation decisions

- Saving the same platform item twice creates independent notes. Transport retry
  deduplication uses the queue action's `Idempotency-Key` and does not impose a
  source uniqueness constraint.
- Extraction may be `complete` while media archival continues separately.
- Each item is limited to 50 media entries, 500 comments, and 1 MiB of transcript
  text across its media.
- Item deletion does not immediately delete shared content-addressed media.
  Reference-aware garbage collection can be added later.
- Engagement represents the latest captured snapshot only.
