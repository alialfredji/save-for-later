# Reddit complete capture integration plan

Status: historical full-capture proposal; the accepted public-feed implementation is documented in `reddit-capture.md`
Last researched: 2026-09-12

The credential-free implementation in PR #18 reads Reddit's public Atom feed for the
post body, available preview media/outbound link, and comments. This was tested
on all four supplied URLs and stored in the isolated test database. Feed
coverage is marked partial because it may omit older comments, reply
relationships, and full gallery or native-video media. The previous app's
Defuddle-on-HTML approach now receives Reddit's network-security page here;
the old `/.json` route returns 403. oEmbed remains the title/author fallback
when the feed is unavailable. The proposed OAuth client, credentials, and full
Data API extraction below are **not implemented or configurable** in this PR.
The outcome below is retained as historical planning context, not a description
of the current application.

Follow-up live testing found that concurrent feed requests intermittently
returned HTTP 429 with `x-ratelimit-remaining: 0` and a roughly one-minute
reset, even for the same public post. The server now serializes and paces feed
requests, retries that response, and reuses a recent successful capture for
duplicate links. Bursts may remain in `processing` for several minutes.

## 1. Outcome

Add Reddit as a first-class `social` platform without recreating the legacy
provider-shaped payload or putting Reddit credentials in the mobile app.

A Reddit share must:

1. appear locally as soon as the user shares or pastes it;
2. preserve the exact submitted receipt;
3. resolve Reddit share redirects to a stable post identity;
4. capture the root post, its ordered media, outbound link, and the full
   publicly/authorized-visible comment tree within explicit bounds;
5. archive supported media through the migrated API;
6. expose honest pending, partial, failed, and retry states; and
7. use the canonical contract owned by
   `docs/social-item-normalization-plan.md`.

“Entire thread” cannot mean an unbounded or guaranteed copy of Reddit. It means
all comments the approved API makes visible to this application after expanding
available continuation nodes, until the tree is exhausted or a documented
safety limit is reached. Moderated, deleted, private, quarantined, age-gated,
or otherwise unavailable content must remain unavailable.

## 2. Constraints and decisions

### Migration boundary

Implement this only after the API migration and canonical payload migration are
complete. Do not add new Supabase functions, legacy payload keys, or direct
database calls from the Reddit work.

The existing migration plan keeps capture orchestration local-first on the
phone. Reddit adds one necessary exception at the dependency boundary: the
mobile adapter identifies the item and starts enrichment, while the migrated
Fastify API performs Reddit-authenticated network calls. The phone then merges
the canonical result into the already-visible local item and queues the normal
API update.

This preserves the proven behavior:

- the receipt is durable before enrichment;
- offline shares remain pending and resume later;
- enrichment state and sync state are independent;
- a failed Reddit request never removes the saved item; and
- no manual refresh or app restart is required.

### Official access is an implementation gate

Use Reddit's approved Data API as the primary structured source. Before coding
the live extractor:

- register the application and complete any required review;
- confirm whether the intended use is commercial and obtain Reddit's written
  permission/contract when required;
- use the OAuth grant approved for this application;
- keep client credentials and access tokens on the Fastify server only; and
- implement the current rate-limit headers and policy requirements rather than
  hard-coding an assumed request allowance.

Reddit states that its APIs have rate limits, that some access is paid, and that
commercial use needs permission. Its Data API terms also restrict use and
require cached/stored API content to be deleted when access terminates. Review
these again at implementation time because they can change:

- [Developer Platform & Accessing Reddit Data](https://support.reddithelp.com/hc/en-us/articles/14945211791892-Reddit-Data-API-Wiki)
- [Reddit Data API Terms](https://redditinc.com/policies/data-api-terms)
- [Reddit API: comments listing](https://www.reddit.com/dev/api/#GET_comments_{article})
- [Reddit API: expand more children](https://www.reddit.com/dev/api/#POST_api_morechildren)

Do not make undocumented public page JSON, browser cookies, logged-in scraping,
or a third-party Reddit mirror the production dependency. Reddit's public web
page returned an anti-bot challenge for all four supplied links during this
research. Reddit's public Atom feed can supply a partial, credential-free
capture; oEmbed provides a title/author fallback. Neither can claim complete
thread capture.

## 3. Supplied acceptance fixtures

Keep the submitted URL unchanged in the immutable capture receipt. The derived
canonical URL must discard share/tracking/challenge parameters and use the
stable base-36 post ID.

| Fixture      | Submitted URL                                         | Stable post ID | Required result                                                                                    |
| ------------ | ----------------------------------------------------- | -------------- | -------------------------------------------------------------------------------------------------- |
| Single image | `https://www.reddit.com/r/ClaudeCode/s/5caBDzUHbo`    | `1wbc03f`      | Root title/body, one ordered image, author, timestamp, metrics, and bounded complete conversation  |
| Text post    | `https://www.reddit.com/r/GithubCopilot/s/70OVVNYndy` | `1wag6w6`      | Root title and Markdown text in reading order, plus bounded complete conversation                  |
| Gallery      | `https://www.reddit.com/r/hiking/s/FH7wzYq3zk`        | `1waod4c`      | Every gallery image in Reddit's declared order, dimensions/captions when present, and conversation |
| YouTube link | `https://www.reddit.com/r/ClaudeAI/s/MSyrP8TQTx`      | `1wbjrtw`      | Reddit root post plus a canonical outbound YouTube relation and optional child YouTube capture     |

The short links currently resolve to normal
`https://www.reddit.com/r/{subreddit}/comments/{postId}/{slug}/` routes. Tests
must not depend on the slug, share token, subreddit casing, tracking query, or
the current redirect response remaining identical.

Add sanitized API response fixtures for these four examples only after approved
API access exists. Remove usernames or comment text from committed fixtures if
it is not needed for a contract assertion.

## 4. Supported identity and URL boundary

### First release

Handle post and comment permalink variants on approved Reddit hosts:

- `reddit.com/r/{subreddit}/comments/{postId}/{slug}`
- `reddit.com/comments/{postId}`
- `redd.it/{postId}`
- `reddit.com/r/{subreddit}/s/{shareToken}`
- `old.reddit.com`, `new.reddit.com`, `www.reddit.com`, and `np.reddit.com`
- comment permalinks below a post

For a comment permalink, the saved social item is still the root post and the
full bounded thread. Preserve the submitted comment URL in the receipt. If the
canonical contract later adds a generic focus/anchor field, store the comment
ID there; do not invent a Reddit-only payload key now.

Subreddit pages, profiles, search results, wiki pages, chat links, modmail,
notifications, and inbox links are not post identities. Save public HTTPS pages
through generic link capture, and mark private/account pages unsupported without
discarding the receipt.

### Identification rules

`canHandle(url)` performs hostname and path-shape checks only. `identify(url)`:

1. preserves `sourceUrl` exactly as supplied;
2. resolves only known Reddit short/share hosts with bounded redirects;
3. rejects redirects outside the Reddit allowlist during identity resolution;
4. extracts the base-36 post ID from a final post route;
5. sets `platform: "reddit"`, `objectType: "post"`, and
   `platformItemId: postId`; and
6. builds a tracker-free canonical permalink from the API response when
   available, otherwise from the resolved route.

Never persist `share_id`, `utm_*`, anti-bot challenge parameters, OAuth tokens,
cookies, or authorization headers. Do not decode or trust a short token as the
stable identity without resolving it.

## 5. Target architecture

```text
Reddit app / pasted URL
        |
        v
mobile immutable receipt + local pending item
        |
        v
mobile/lib/capture/reddit/index.mjs
  canHandle -> identify -> extract(dependencies)
        |
        v
authenticated Fastify Reddit extraction endpoint
        |
        +--> Reddit OAuth/API client
        +--> post + comments + morechildren expansion
        +--> canonical validation and bounded response
        |
        v
mobile merges processor-owned sections and queues normal saved-item update
        |
        v
existing API media jobs archive images/thumbnails
        +--> existing Groq path transcribes supported native video
```

Keep the first implementation small. PostgreSQL remains the durable queue for
media work; do not introduce Redis, a general workflow engine, a proxy service,
or a second saved-item representation.

### Proposed files after migration

```text
mobile/lib/capture/reddit/index.mjs
mobile/lib/reddit.test.mjs
mobile/scripts/test-reddit-links.mjs

api/src/capture/reddit/client.ts
api/src/capture/reddit/extract.ts
api/src/routes/reddit-capture.ts
api/test/reddit-capture.test.ts
api/test/fixtures/reddit/
```

Exact route registration should follow the final migrated API layout. The
logical endpoint accepts one recognized Reddit source URL and returns only the
canonical adapter result. It must use the existing bearer authentication,
stable JSON errors, request limits, logging redaction, and runtime validation.

## 6. Extraction flow

### Stage A: save first

Both manual paste and native iOS share use the shared capture builder. Persist:

- the exact submitted URL and any OS-provided text/files;
- capture method and capture time;
- best-effort preliminary Reddit identity; and
- `process_status: pending` independently of sync state.

If the phone is offline or the short link cannot yet resolve, the item remains
visible with a retryable identity/source issue.

### Stage B: fetch the root and thread

The API client obtains and caches an application token according to the
approved OAuth flow. It requests the root post and comment listing by stable
post ID, then expands every returned continuation node in bounded batches.

Recommended initial limits, all server configuration rather than payload data:

```text
REDDIT_MAX_COMMENTS=1000
REDDIT_MAX_DEPTH=32
REDDIT_MAX_MORE_REQUESTS=50
REDDIT_MAX_RESPONSE_BYTES=10485760
REDDIT_CAPTURE_TIMEOUT_MS=30000
REDDIT_MAX_MEDIA=20
```

Stop when the tree is exhausted or the first cap is reached. Retry `429` and
transient `5xx` responses with bounded backoff, respecting Reddit's response
headers. Do not retry permanent authorization, privacy, quarantine, deletion,
or not-found outcomes indefinitely.

### Stage C: normalize once

Provider field names stop inside `api/src/capture/reddit/`. The API returns the
same canonical sections used by every adapter, not raw Reddit JSON and not
database columns. The mobile pipeline owns receipt preservation, local status
changes, and merging the response without overwriting `annotation` or `tags`.

### Stage D: archive and derive

After the normalized item is persisted, reuse the migrated API's existing media
jobs to archive Reddit images, gallery images, avatars, and thumbnails. Validate
the downloaded bytes, enforce size/type limits, and store only authenticated
file routes in `storagePath` fields.

For native Reddit video, archive an approved downloadable rendition when the
API exposes one, attach the existing Groq transcript result to that video media
object, and keep transcription independent from root extraction. Do not fetch
arbitrary manifests or CDN URLs outside the reviewed host allowlist.

For an external YouTube post, store the canonical YouTube URL in `links`. The
Reddit post remains the root saved item. Reuse the existing YouTube adapter for
an optional bounded child capture; do not copy YouTube provider fields into the
Reddit payload or treat a YouTube thumbnail as Reddit gallery media.

## 7. Provider-to-canonical mapping

| Reddit data                | Canonical destination           | Rule                                                                           |
| -------------------------- | ------------------------------- | ------------------------------------------------------------------------------ |
| post ID                    | `platform_item_id` and identity | Lowercase base-36 ID; use the post, not share token or comment ID              |
| permalink                  | `canonical_url`                 | Absolute tracker-free Reddit permalink                                         |
| title + self text          | `payload.content.text`          | Title, blank line, then Markdown body; never silently drop either              |
| post creation time         | `payload.content.createdAt`     | Convert epoch seconds to ISO 8601                                              |
| post author                | `payload.author`                | Name/handle/profile URL; null unavailable fields honestly                      |
| comment count              | `payload.engagement.comments`   | Reported snapshot plus `capturedAt`                                            |
| score/upvote ratio         | Contract decision               | Do not mislabel score as likes; see section 8                                  |
| single image               | `payload.media[0]`              | Prefer original approved source, include dimensions and alt text when exposed  |
| gallery                    | `payload.media[]`               | Follow `gallery_data.items` order; look up each media ID; contiguous positions |
| native video               | one video media object          | Include approved source/thumbnail/duration; attach transcript to this object   |
| external URL               | `payload.links[]`               | Canonical outbound URL with available title/description                        |
| comments/replies           | `payload.comments.items[]`      | Flatten in deterministic preorder; preserve `id`, `parentId`, and position     |
| reported/expanded comments | `payload.comments` summary      | Set captured/reported counts, status, and `truncated` truthfully               |
| extractor metadata         | `payload.processing`            | Version, attempts, time, and stable issues only                                |

Deleted or removed comments may retain the API's public placeholder and ID so
children still have a valid parent relationship. Never attempt to recover prior
text. Preserve Markdown as text; formatting for display is allowed, but do not
rewrite the author's meaning.

Comment ordering must be deterministic for the same fixture. Preserve the API
listing order, visit each reply subtree in preorder, and append expanded
continuations at their declared location where the API permits. Do not sort by
local timestamps after extraction because that destroys thread order.

## 8. Canonical contract decisions before implementation

Reddit exposes concepts that schema version 1 does not represent cleanly. Make
these decisions in `docs/social-item-normalization-plan.md` before writing the
extractor, then update runtime validation, API fixtures, mobile adapters, and
rendering together.

1. **Score:** Reddit score is not a like count. Recommended: add a generic
   optional `engagement.score` key usable by ranked/voted platforms. Otherwise
   omit it; never map it to `likes`.
2. **Community context:** subreddit/community is useful but has no canonical
   home. Recommended for the first release: derive it for display from the
   canonical URL and do not persist a Reddit-only object. Add a generic
   `context/community` structure later only if another platform needs it.
3. **Focused comment:** schema version 1 has no generic relation to the comment
   that was originally shared. Recommended: preserve only the source URL in the
   first release; add a generic focus field only with a real UI requirement.
4. **Tombstones:** confirm that canonical comment text can contain the public
   `[deleted]`/`[removed]` placeholder while author fields are null.
5. **Repeated saves:** apply the repository-wide repeated-save decision. Do not
   add a Reddit-specific uniqueness constraint.

These are contract refinements, not permission to add arbitrary provider JSON.

## 9. Status and issue behavior

Use the migrated canonical `process_status` as the queryable status:

- `pending`: receipt exists; extraction has not started or awaits connectivity;
- `processing`: identity, post, comments, media, or transcript work is active;
- `complete`: root post and all applicable supported stages completed, and the
  visible comment tree was exhausted inside the configured bounds;
- `partial`: useful root content exists but comments/media/transcript are known
  incomplete, access-limited, or capped; and
- `failed`: no useful normalized root content could be extracted.

Suggested stable issue codes:

```text
REDDIT_AUTH_REQUIRED
REDDIT_ACCESS_DENIED
REDDIT_RATE_LIMITED
REDDIT_POST_UNAVAILABLE
REDDIT_THREAD_TRUNCATED
REDDIT_COMMENT_EXPANSION_FAILED
REDDIT_MEDIA_UNAVAILABLE
REDDIT_API_RESPONSE_INVALID
```

Use the existing generic codes where they already express the condition, such
as `PUBLIC_DATA_LIMITED`, `MEDIA_DOWNLOAD_FAILED`, and
`TRANSCRIPT_UNAVAILABLE`. Messages are diagnostics, not branching inputs.

When `capturedCount < reportedCount`, a continuation remains, or a cap stops
expansion, set comment status to `partial`, `truncated: true`, and record the
specific issue. A reported count can also include comments the API intentionally
does not expose, so equality alone is not proof of completeness; exhaustion of
the API tree is the primary signal.

## 10. Security, privacy, and compliance

- Accept HTTPS only and reject embedded URL credentials.
- Resolve and validate DNS/redirect targets on every hop; block private,
  loopback, link-local, multicast, metadata-service, and internal ranges.
- Allow only reviewed Reddit hosts during identity/API redirects and reviewed
  media hosts during media download.
- Bound redirects, bytes, decompression, time, comment count, depth, media
  count, and concurrency.
- Validate all API responses and downloaded MIME bytes before storage.
- Never log Reddit tokens, cookies, signed media URLs, post bodies, comments,
  transcripts, or raw response JSON.
- Encrypt server backups and authenticated media delivery; apply the existing
  saved-item ownership check to extraction and files.
- Do not persist raw/debuggable provider responses. Keep extractor version,
  provenance, stable issue codes, and sanitized test fixtures instead.
- Support deletion of the saved item, archived media, transcripts, comments,
  and API-derived cached data as one operation.
- Add an operational kill switch that disables new Reddit API calls and a
  documented purge procedure if Reddit access is revoked or terms require it.
- Do not use captured Reddit content to train a model. Treat transcription or
  other AI processing as a separately disclosed, approved use.

## 11. Testing plan

### Deterministic mobile tests

- all supported host/path variants and rejected lookalike domains;
- short-link resolution, redirect limits, off-domain redirect rejection, and
  tracker-free canonical URLs;
- post ID extraction independent of slug/subreddit/query;
- manual paste and native share produce an immediate pending local item;
- pending work survives restart/offline state and resumes;
- running/complete, partial, failed, and retry transitions preserve receipt,
  annotation, tags, and sync state;
- repeated shares in one app session remain independent according to the global
  repeated-save rule; and
- returned canonical sections render through shared content, media, comments,
  links, transcript, and “All captured context” components.

### Deterministic API tests

- OAuth token caching/refresh, secret redaction, `401`, `403`, `404`, `429`,
  transient `5xx`, timeout, invalid JSON, and oversized response behavior;
- text, image, gallery, external link, and native video post mapping;
- gallery order and HTML-entity decoding without URL corruption;
- nested comments, continuation expansion, deleted/removed placeholders,
  deterministic preorder, caps, and partial status;
- malformed IDs, cyclic/duplicate comment references, and missing parents;
- runtime contract rejection of arbitrary/provider-shaped fields;
- SSRF and media allowlist defenses; and
- concurrent user edits are not overwritten by processor updates.

Use mocked HTTP at both boundaries. Unit and contract tests must not call Reddit.

### Live verification

`mobile/scripts/test-reddit-links.mjs` reads Reddit fixtures from `docs/links.md`
and reports identity, root text, author, media order/count, outbound links,
comment captured/reported counts, truncation, issues, and extractor version.
Live verification is diagnostic and may fail because of authorization, policy,
moderation, deletion, or platform changes; it is not the deterministic CI gate.

After automated checks pass, verify on a physical iPhone:

1. paste each supplied link via Add new;
2. share each from the Reddit app;
3. repeat a previously saved share without restarting;
4. test offline save, reconnect, interruption, and retry;
5. confirm immediate appearance and live state changes without refresh;
6. inspect all root, media, link, transcript, and comment fields; and
7. confirm the gallery is ordered and the YouTube child does not replace the
   Reddit root item.

## 12. Implementation sequence

### Phase 0: gates and contract

- Finish and verify the API/canonical migration.
- Decide section 8 and update the canonical contract first.
- Obtain approved Reddit API access and record allowed use, grant, limits,
  retention, and deletion requirements outside the repository secrets.
- Add the four URLs to the fixture manifest in `docs/links.md`.

Exit: schema, credentials approach, and fixture expectations are reviewed.

### Phase 1: identity and durable receipt

- Add the isolated mobile Reddit adapter with URL detection and identification.
- Register it once in the shared adapter registry.
- Cover paste/share, redirects, retries, offline persistence, and repeat saves.

Exit: every supplied URL appears immediately and has a stable post identity or
an honest pending identity issue.

### Phase 2: server extraction

- Add the server-only OAuth client and bounded extraction endpoint.
- Map root text, author, timestamp, metrics, single image, gallery, native
  video, external link, and comments directly to the canonical contract.
- Expand continuation nodes within the configured caps.
- Add sanitized fixtures and deterministic contract tests.

Exit: the four supplied shapes produce valid canonical payloads without raw
provider fields or client-side secrets.

### Phase 3: media, transcript, and child capture

- Feed normalized media into existing archive jobs.
- Attach Groq transcript results to native video media when applicable.
- Reuse the YouTube adapter for the bounded external-link child.

Exit: durable media paths and child relationships survive source URL expiry or
report precise partial issues.

### Phase 4: reliability and acceptance

- Add rate-limit handling, health telemetry without content logging, stale-job
  recovery, retry controls, kill switch, and API-content purge procedure.
- Run root/mobile/API test, lint, typecheck, formatting, and bundle checks.
- Run the live-link script and physical-device matrix.
- Document verified counts and any platform limitation at that time.

Exit: Reddit meets the same local-first, migration-safe acceptance standard as
the existing platforms.

## 13. Definition of done

- No Reddit credential or token exists in the mobile bundle, logs, fixtures, or
  committed environment files.
- Both native shares and pasted links save immediately and enrich without a
  refresh/restart.
- The exact receipt and tracker-free stable identity are both retained.
- All four supplied formats pass deterministic contract fixtures and live
  verification records an honest result.
- Root post, ordered media, outbound link, and the full bounded comment tree use
  canonical fields and shared UI.
- Comment completeness and every missing applicable stage are explicit.
- Media archiving and transcripts reuse migrated API facilities.
- Offline, restart, retry, repeat-share, concurrency, and user-edit ownership
  behavior pass.
- Security, rate-limit, deletion, access-revocation, and commercial-use gates
  are documented and tested.
- No Supabase dependency, legacy payload shape, Reddit-only schema, raw API
  response, or brittle production HTML scraper is introduced.
