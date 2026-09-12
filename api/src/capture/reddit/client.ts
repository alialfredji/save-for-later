import { Agent, fetch as undiciFetch } from 'undici';
import { ApiError } from '../../errors.js';
import { createPinnedLookup, validateRemoteUrl } from '../../media/download.js';
import { normalizeRedditOEmbed } from './extract.js';
import { normalizeRedditFeed } from './feed.js';

const USER_AGENT = 'save-for-later/1.0';
const HOSTS = new Set(['reddit.com', 'www.reddit.com', 'old.reddit.com', 'new.reddit.com', 'np.reddit.com', 'redd.it']);
const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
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

export function createRedditClient(fetcher: typeof fetch = pinnedFetch) {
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
          signal: AbortSignal.timeout(10_000), headers: { 'User-Agent': USER_AGENT, Accept: 'application/atom+xml' },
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
      headers: { 'User-Agent': USER_AGENT } });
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
      const response = await fetcher(current.href, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { 'User-Agent': USER_AGENT } });
      if (response.status < 300 || response.status >= 400) throw new ApiError(422, 'REDDIT_POST_UNAVAILABLE', 'Reddit share URL did not resolve to a post');
      const location = response.headers.get('location');
      if (!location) throw new ApiError(422, 'REDDIT_POST_UNAVAILABLE', 'Reddit redirect was incomplete');
      current = allowedUrl(new URL(location, current).href);
      if (!supportedPath(current)) throw new ApiError(422, 'REDDIT_POST_UNAVAILABLE', 'Reddit redirect was not a post');
    }
    throw new ApiError(422, 'REDDIT_POST_UNAVAILABLE', 'Reddit redirect limit exceeded');
  }

  async function capture(sourceUrl: string) {
    const id = await resolve(sourceUrl);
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

  return { capture, resolve };
}
