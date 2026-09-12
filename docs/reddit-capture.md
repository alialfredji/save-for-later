# Reddit capture: configuration and verification

Reddit capture saves a local receipt before enrichment. Pasted post permalinks,
`redd.it` links, and `/r/{subreddit}/s/{token}` shares are recognized. The exact
submitted URL remains `sourceUrl`. The server resolves the stable post ID and
reads Reddit's public Atom feed. When available, the feed supplies the title,
post body, author, preview image, outbound link, and available comments.

The feed may omit older comments, reply relationships, full gallery media, or
playable native video, so capture is always marked `partial`. Reddit currently
allows few public-feed requests. The server serializes them, waits for Reddit's
rate-limit reset, retries throttled requests, and reuses recent results for
duplicate posts. Several items in a burst may show `processing` for a few
minutes. If the feed remains unavailable, the server falls back to Reddit's
public oEmbed title and author preview with a retryable issue. It does not
store or render oEmbed HTML. If the preview also fails, the saved receipt
remains retryable.

Capture uses the app's existing bearer token. No Reddit account, client ID,
client secret, or Reddit environment setting is needed. The public-fetch path
validates Reddit URLs and redirects, pins resolved IP addresses, and limits
responses to 10 MiB. The current image worker archives supported feed preview
images through authenticated file routes. Native Reddit video remains a
remote source when linked; it is not downloaded or transcribed here.

## Diagnostics

Run `API_URL=... API_TOKEN=... npm --prefix mobile run test:reddit:live` to
query the four URLs in `docs/links.md`. The script prints IDs, status, media
order, comment counts, truncation, and issue codes without printing post or
comment text or credentials. A successful feed reports
`REDDIT_FEED_THREAD_PARTIAL`; `REDDIT_FEED_UNAVAILABLE` or
`REDDIT_FEED_RATE_LIMITED` means title and author only. Use **Retry missing
context** later when that happens. Deterministic API and mobile tests mock
Reddit HTTP responses.

## Isolated Expo Web test stack

The Reddit worktree can run beside other Compose projects. In `api/.env`, set
unique host ports with `API_BIND_ADDRESS=127.0.0.1`, `API_PORT=3188`, and
`POSTGRES_PORT=5542`. Give `POSTGRES_PASSWORD` and `API_TOKEN` independent,
random values, and point `DATABASE_URL` at local port 5542. Keep this file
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
not the token. Do not publish this proxy or bind it to a public network.

The four examples in `docs/links.md` can be pasted with **Add new**. Each saves
immediately to this stack's PostgreSQL database, then receives public-feed
capture when available. Leave the browser open while queued items show
`processing`. Expo Web covers paste, storage, display, and retry. An iOS build
is only needed to verify the native share extension or other native behavior.

The original `reddit-integration-plan.md` describes a broader full-thread
goal. That future work would require separate approval and implementation;
the current app has no Reddit OAuth or Data API path.
