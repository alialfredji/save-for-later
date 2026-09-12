# Reddit capture: configuration and verification

Reddit capture saves a local receipt before enrichment. Pasted post permalinks,
`redd.it` links, and `/r/{subreddit}/s/{token}` shares are recognized. The exact
submitted URL remains `sourceUrl`. With no Reddit Data API credentials, the
server resolves the stable post ID and reads the public Atom feed for the post.
When Reddit serves the feed, capture includes the title, post body, author,
preview image, outbound link, and available comments. The feed does not promise
all comments, reply relationships, full gallery media, or a playable native
video, so capture is marked `partial`. Reddit currently returns a very small
public-feed request allowance. The server serializes feed requests, waits for
Reddit's `x-ratelimit-reset` window, retries a throttled request, and reuses a
recent successful feed capture for duplicate links. A burst may therefore show
several items as `processing` for a few minutes. If Reddit still blocks or
rate-limits the feed after the bounded retries, the server falls back to the
public oEmbed title and author preview with a specific retryable issue. That
fallback is also marked `partial` and has no body, media, or comments. If
approved Data API access is enabled,
the same route returns canonical root content, ordered images, outbound links,
and a bounded comment tree. The route uses the app's existing bearer token;
Reddit OAuth credentials never go into the mobile app.

The public fallback reads only oEmbed's title and author fields; it does not
store or render the returned embed HTML. Reddit's
[Embeds Terms](https://redditinc.com/policies/embeds-terms) and other applicable
terms should be reviewed before distributing this app.

## Access gate

Full Data API extraction is **off by default**. Public feed capture works
without Reddit OAuth credentials when Reddit serves the feed. Keep
`REDDIT_ENABLED=false` until Reddit has
approved this application's intended use and the applicable grant, limits,
retention, and deletion terms have been recorded outside this repository.
Reddit's [Data API terms](https://redditinc.com/policies/data-api-terms) and
[API documentation](https://www.reddit.com/dev/api/) must be checked when access
is granted. This implementation uses a server-side `client_credentials` grant;
change that grant if the approval specifies another one. Configure
`REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET`, and an identifying
`REDDIT_USER_AGENT` only in the server environment, then set
`REDDIT_ENABLED=true` and restart Fastify. Never set these as `EXPO_PUBLIC_*`.

The server caps the response at 10 MiB, comments at the canonical 500-item
limit, depth at 32, continuation requests at 50, and redirects at 5. It retries
rate limits and transient server errors twice, with bounded delay. An incomplete
tree is marked `partial`; inaccessible posts fail without deleting the receipt.
The current image media worker archives supported Reddit images, gallery
images, and thumbnails through authenticated file routes. Native Reddit video
remains a remote media source and has no automatic transcript yet. Outbound
YouTube links are recorded as links; automatic child capture is not included.
Those two stages need separately approved media/AI handling before enabling
them.

## Diagnostics

Run `API_URL=... API_TOKEN=... npm --prefix mobile run test:reddit:live` to query
the four URLs in `docs/links.md`. The script prints IDs, status, media order,
comment counts, truncation, and issue codes, without printing post/comment text
or credentials. With the switch off, a successful feed response reports
`REDDIT_FEED_THREAD_PARTIAL` with body, available image/link, and comments.
When the feed is unavailable, `REDDIT_FEED_UNAVAILABLE` or
`REDDIT_FEED_RATE_LIMITED` means title/author only; use **Retry missing
context** later.
Deterministic API and mobile tests use mocked HTTP and do not call Reddit.

## Isolated Expo Web test stack

The Reddit worktree can run beside other Compose projects. In `api/.env`, set
unique host ports with `API_BIND_ADDRESS=127.0.0.1`, `API_PORT=3188`, and
`POSTGRES_PORT=5542`. Give `POSTGRES_PASSWORD` and `API_TOKEN` independent,
random values, and point `DATABASE_URL` at the local port 5542. Keep this file
untracked. Start the isolated containers from `api/`:

```sh
docker compose --project-name reddit-capture-test --env-file .env up -d --build
```

From `mobile/`, run these in separate terminals:

```sh
EXPO_PUBLIC_LOCAL_API_PROXY=true npm run web -- --port 8189
node --env-file=../api/.env scripts/local-web-proxy.mjs
```

Open `http://127.0.0.1:8188` on the same computer. The proxy listens only on
loopback, forwards browser API calls to port 3188, and inserts the server API
token. The browser bundle contains only the literal `local-web-proxy` marker,
not the actual token. Do not publish this proxy or bind it to a public network.

The four examples in `docs/links.md` can be pasted with **Add new**. Each saves
immediately to this stack's PostgreSQL database, then gets a partial public
feed capture when available. Multiple submissions queue behind Reddit's feed
rate limit, so leave the browser open while items show `processing`. If Reddit
cannot provide the feed after retries, the app uses the title/author preview
and explains the reason; if that also fails, the receipt remains retryable.
Once approved Data API access and credentials are present, set
`REDDIT_ENABLED=true`, restart the API container, and use **Retry missing
context** on existing items for a fuller media and comment tree. Expo Web
covers paste, storage, display, and retry. An iOS build is only needed to
verify the native share extension or other native behaviors.

## Revocation and deletion

If access ends, set `REDDIT_ENABLED=false` and restart the API before doing
anything else. Revoke the Reddit client secret. Back up the database, then
remove Reddit-derived `payload`, `canonical_url`, and `platform_item_id` from
Reddit items while retaining user-owned `annotation`, `tags`, and the original
receipt. Remove their `media_download_jobs` and delete orphaned Reddit media
files only after checking no other item references each content-addressed path.
The current repository has no automated reference-aware media garbage collector,
so this last step is manual. Confirm the exact deletion requirements in the
approved Reddit agreement before running a purge.
