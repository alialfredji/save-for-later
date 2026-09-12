import { Agent, fetch as undiciFetch } from 'undici';
import { ApiError } from '../../errors.js';
import { createPinnedLookup, validateRemoteUrl } from '../../media/download.js';
import { normalizeRedditListing, normalizeRedditOEmbed } from './extract.js';
import { normalizeRedditFeed } from './feed.js';

type Thing = { kind?: string; data?: { children?: string[]; replies?: { data?: { children?: Thing[] } } } };
const HOSTS = new Set(['reddit.com', 'www.reddit.com', 'old.reddit.com', 'new.reddit.com', 'np.reddit.com', 'redd.it']);
const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
const MAX_MORE_REQUESTS = 50;
const MAX_REDIRECTS = 5;
const MAX_FEED_ATTEMPTS = 4;
const FEED_CACHE_MS = 5 * 60_000;
const MAX_FEED_CACHE_ITEMS = 32;

function allowedUrl(value: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new ApiError(400, 'REDDIT_URL_INVALID', 'Invalid Reddit URL'); }
  // URL.origin excludes userinfo, so this rejects embedded credentials.
  const hasUserInfo = url.href !== `${url.origin}${url.pathname}${url.search}${url.hash}`;
  if (url.protocol !== 'https:' || hasUserInfo || url.port || !HOSTS.has(url.hostname.toLowerCase()))
    throw new ApiError(400, 'REDDIT_URL_INVALID', 'Invalid Reddit URL');
  return url;
}

function postId(url: URL): string | null {
  const parts = url.pathname.split('/').filter(Boolean);
  let value: string | undefined;
  if (url.hostname === 'redd.it' && parts.length === 1) value = parts[0];
  else if (parts[0]?.toLowerCase() === 'comments') value = parts[1];
  else if (parts[0]?.toLowerCase() === 'r' && parts[1] && parts[2]?.toLowerCase() === 'comments') value = parts[3];
  return value && /^[a-z0-9]{3,12}$/i.test(value) ? value.toLowerCase() : null;
}

function supportedPath(url: URL) {
  if (postId(url)) return true;
  const parts = url.pathname.split('/').filter(Boolean);
  return parts[0]?.toLowerCase() === 'r' && Boolean(parts[1]) && parts[2]?.toLowerCase() === 's' &&
    /^[a-z0-9]{6,32}$/i.test(parts[3] || '') && parts.length === 4;
}

async function pinnedFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const url = new URL(String(input));
  const { addresses } = await validateRemoteUrl(url.href);
  const dispatcher = new Agent({ connect: { lookup: createPinnedLookup(addresses) } });
  try {
    const response = await undiciFetch(url, { ...init, redirect: 'manual', dispatcher } as any);
    const chunks: Buffer[] = [];
    let size = 0;
    if (response.body) for await (const chunk of response.body) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > MAX_RESPONSE_BYTES) throw new ApiError(502, 'REDDIT_API_RESPONSE_INVALID', 'Reddit response exceeded the size limit');
      chunks.push(bytes);
    }
    return new Response(Buffer.concat(chunks), { status: response.status, headers: response.headers as HeadersInit });
  } finally { await dispatcher.close(); }
}

async function readJson(response: Response): Promise<any> {
  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > MAX_RESPONSE_BYTES) throw new ApiError(502, 'REDDIT_API_RESPONSE_INVALID', 'Reddit response exceeded the size limit');
  const reader = response.body?.getReader();
  if (!reader) throw new ApiError(502, 'REDDIT_API_RESPONSE_INVALID', 'Reddit response was empty');
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    length += part.value.length;
    if (length > MAX_RESPONSE_BYTES) { await reader.cancel(); throw new ApiError(502, 'REDDIT_API_RESPONSE_INVALID', 'Reddit response exceeded the size limit'); }
    chunks.push(part.value);
  }
  try { return JSON.parse(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8')); }
  catch { throw new ApiError(502, 'REDDIT_API_RESPONSE_INVALID', 'Reddit returned invalid JSON'); }
}

export type RedditConfig = { enabled: boolean; clientId?: string; clientSecret?: string; userAgent?: string };

export function createRedditClient(config: RedditConfig, fetcher: typeof fetch = pinnedFetch) {
  let token: { value: string; expiresAt: number } | undefined;
  const agent = config.userAgent || 'save-for-later/1.0';
  type PublicResult = ReturnType<typeof normalizeRedditFeed> | ReturnType<typeof normalizeRedditOEmbed>;
  const feedCache = new Map<string, { expiresAt: number; result: ReturnType<typeof normalizeRedditFeed> }>();
  const feedInFlight = new Map<string, Promise<PublicResult>>();
  let feedQueue: Promise<void> = Promise.resolve();
  let feedNextAt = 0;

  async function waitForFeedWindow() {
    const delay = feedNextAt - Date.now();
    if (delay > 0) await new Promise((done) => setTimeout(done, delay));
  }

  function noteFeedLimit(response: Response, attempt: number) {
    const remaining = Number(response.headers.get('x-ratelimit-remaining'));
    const reset = Number(response.headers.get('x-ratelimit-reset'));
    if ((response.status === 429 || (Number.isFinite(remaining) && remaining <= 0)) &&
        Number.isFinite(reset) && reset > 0) {
      feedNextAt = Math.max(feedNextAt, Date.now() + Math.min(reset * 1000 + 1500, 61_500));
    } else if (response.status === 429) {
      feedNextAt = Math.max(feedNextAt, Date.now() + (attempt + 1) * 250);
    }
  }

  async function publicCapture(id: string): Promise<PublicResult> {
    const identity = { platform: 'reddit' as const, objectType: 'post' as const,
      platformItemId: id, sourceUrl: `https://www.reddit.com/comments/${id}/`,
      canonicalUrl: `https://www.reddit.com/comments/${id}/` };
    let feedIssue = 'REDDIT_FEED_UNAVAILABLE';
    for (let attempt = 0; attempt < MAX_FEED_ATTEMPTS; attempt += 1) {
      await waitForFeedWindow();
      let feed: Response;
      try {
        feed = await fetcher(`https://www.reddit.com/r/all/comments/${id}/.rss?limit=100`, {
          signal: AbortSignal.timeout(10_000), headers: { 'User-Agent': agent, Accept: 'application/atom+xml' },
        });
      } catch { break; }
      noteFeedLimit(feed, attempt);
      if (feed.status === 429) {
        feedIssue = 'REDDIT_FEED_RATE_LIMITED';
        continue;
      }
      if (feed.ok && /(?:atom\+xml|application\/xml|text\/xml)/i.test(feed.headers.get('content-type') || '')) {
        try {
          const body = await feed.text();
          if (Buffer.byteLength(body) <= MAX_RESPONSE_BYTES) {
            const result = normalizeRedditFeed(identity, body);
            feedCache.set(id, { result, expiresAt: Date.now() + FEED_CACHE_MS });
            if (feedCache.size > MAX_FEED_CACHE_ITEMS) feedCache.delete(feedCache.keys().next().value!);
            return result;
          }
        } catch { /* The public feed may be malformed; keep the preview fallback. */ }
      }
      break;
    }
    const permalink = `https://www.reddit.com/r/all/comments/${id}/`;
    const url = `https://www.reddit.com/oembed?url=${encodeURIComponent(permalink)}`;
    const response = await fetcher(url, { signal: AbortSignal.timeout(10_000),
      headers: { 'User-Agent': agent } });
    if (response.status === 429) throw new ApiError(503, 'REDDIT_RATE_LIMITED', 'Reddit temporarily rate-limited capture; retry later');
    if (!response.ok) throw new ApiError(502, 'REDDIT_POST_UNAVAILABLE', 'Reddit public preview is unavailable');
    return normalizeRedditOEmbed(identity, await readJson(response), undefined, feedIssue);
  }

  async function resolve(sourceUrl: string) {
    let current = allowedUrl(sourceUrl);
    if (!supportedPath(current)) throw new ApiError(400, 'REDDIT_URL_INVALID', 'URL is not a Reddit post');
    for (let index = 0; index <= MAX_REDIRECTS; index += 1) {
      const id = postId(current);
      if (id) return id;
      const response = await fetcher(current.href, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { 'User-Agent': agent } });
      if (response.status < 300 || response.status >= 400) throw new ApiError(422, 'REDDIT_POST_UNAVAILABLE', 'Reddit share URL did not resolve to a post');
      const location = response.headers.get('location');
      if (!location) throw new ApiError(422, 'REDDIT_POST_UNAVAILABLE', 'Reddit redirect was incomplete');
      current = allowedUrl(new URL(location, current).href);
      if (!supportedPath(current)) throw new ApiError(422, 'REDDIT_POST_UNAVAILABLE', 'Reddit redirect was not a post');
    }
    throw new ApiError(422, 'REDDIT_POST_UNAVAILABLE', 'Reddit redirect limit exceeded');
  }

  async function accessToken() {
    if (!config.enabled || !config.clientId || !config.clientSecret || !config.userAgent)
      throw new ApiError(503, 'REDDIT_AUTH_REQUIRED', 'Reddit Data API access is not configured');
    if (token && token.expiresAt > Date.now() + 60_000) return token.value;
    const basic = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64');
    const response = await fetcher('https://www.reddit.com/api/v1/access_token', {
      method: 'POST', signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Basic ${basic}`, 'User-Agent': agent, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=client_credentials',
    });
    if (!response.ok) throw new ApiError(503, 'REDDIT_AUTH_REQUIRED', 'Reddit OAuth authorization failed');
    const data = await readJson(response);
    if (typeof data.access_token !== 'string' || !Number.isFinite(data.expires_in))
      throw new ApiError(502, 'REDDIT_API_RESPONSE_INVALID', 'Reddit OAuth response was invalid');
    token = { value: data.access_token, expiresAt: Date.now() + data.expires_in * 1000 };
    return token.value;
  }

  async function api(path: string, init: RequestInit = {}) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const bearer = await accessToken();
      const response = await fetcher(`https://oauth.reddit.com${path}`, {
        ...init, redirect: 'manual', signal: AbortSignal.timeout(30_000),
        headers: { 'User-Agent': agent, Authorization: `Bearer ${bearer}`, ...(init.headers || {}) },
      });
      if (response.status === 401 && attempt === 0) { token = undefined; continue; }
      if (response.status === 429 || response.status >= 500) {
        if (attempt < 2) {
          const reset = Number(response.headers.get('x-ratelimit-reset'));
          const wait = Math.min(2000, Math.max(250,
            Number(response.headers.get('retry-after')) * 1000 ||
            (Number.isFinite(reset) && reset > 0 ? reset * 1000 : 0) ||
            (attempt + 1) * 500));
          await new Promise((done) => setTimeout(done, wait));
          continue;
        }
        throw new ApiError(503, response.status === 429 ? 'REDDIT_RATE_LIMITED' : 'REDDIT_POST_UNAVAILABLE', 'Reddit API is temporarily unavailable');
      }
      if (response.status === 403) throw new ApiError(403, 'REDDIT_ACCESS_DENIED', 'Reddit did not permit access to this post');
      if (response.status === 404) throw new ApiError(404, 'REDDIT_POST_UNAVAILABLE', 'Reddit post was not found');
      if (!response.ok || response.status >= 300) throw new ApiError(502, 'REDDIT_API_RESPONSE_INVALID', 'Reddit API request failed');
      return readJson(response);
    }
    throw new ApiError(503, 'REDDIT_POST_UNAVAILABLE', 'Reddit API request failed');
  }

  async function capture(sourceUrl: string) {
    const id = await resolve(sourceUrl);
    if (!config.enabled) {
      const cached = feedCache.get(id);
      if (cached && cached.expiresAt > Date.now())
        return { ...cached.result, identity: { ...cached.result.identity, sourceUrl } };
      if (cached) feedCache.delete(id);
      let pending = feedInFlight.get(id);
      if (!pending) {
        pending = feedQueue.then(() => publicCapture(id));
        feedQueue = pending.then(() => undefined, () => undefined);
        feedInFlight.set(id, pending);
        void pending.finally(() => feedInFlight.delete(id)).catch(() => undefined);
      }
      const result = await pending;
      return { ...result, identity: { ...result.identity, sourceUrl } };
    }
    const listings = await api(`/comments/${id}.json?raw_json=1&limit=500&depth=32`);
    const expanded: Thing[] = [];
    const queue: Thing[] = [];
    function collect(things: Thing[], depth = 0) {
      if (depth > 32) return;
      for (const thing of things) {
        if (thing.kind === 'more' && thing.data?.children?.length) queue.push(thing);
        const replies = thing.data?.replies?.data?.children;
        if (Array.isArray(replies)) collect(replies, depth + 1);
      }
    }
    collect(listings?.[1]?.data?.children || []);
    let expansionIssue;
    let requests = 0;
    while (queue.length && requests < MAX_MORE_REQUESTS && expanded.length < 500) {
      const more = queue.shift()!;
      const children = more.data?.children || [];
      for (let offset = 0; offset < children.length; offset += 100) {
        if (requests >= MAX_MORE_REQUESTS) break;
        try {
          const params = new URLSearchParams({ api_type: 'json', link_id: `t3_${id}`, children: children.slice(offset, offset + 100).join(','), raw_json: '1' });
          const result = await api('/api/morechildren', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: params.toString() });
          const things = result?.json?.data?.things;
          if (!Array.isArray(things)) throw new Error('Invalid continuation response');
          expanded.push(...things);
          collect(things);
          requests += 1;
        } catch {
          expansionIssue = { stage: 'comments', code: 'REDDIT_COMMENT_EXPANSION_FAILED', message: 'Reddit comment expansion failed.', retryable: true };
          queue.length = 0;
          break;
        }
      }
    }
    if (queue.length && !expansionIssue) expansionIssue = { stage: 'comments', code: 'REDDIT_THREAD_TRUNCATED', message: 'Reddit comment expansion reached the request limit.', retryable: false };
    return normalizeRedditListing({ platform: 'reddit', objectType: 'post', platformItemId: id,
      sourceUrl, canonicalUrl: `https://www.reddit.com/comments/${id}/` }, listings, expanded, expansionIssue);
  }

  return { capture, resolve };
}
