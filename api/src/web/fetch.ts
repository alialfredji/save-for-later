import { promises as dns } from 'node:dns';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';
import { Agent, request } from 'undici';
import { createPinnedLookup, safeNetworkCauseCode } from '../media/download.js';

export class WebIssue extends Error {
  constructor(public code: string, message: string, public retryable: boolean) { super(message); }
}

export type WebResponse = { finalUrl: string; contentType: string; body: Buffer; status: number; bytes: number };
export type WebFetchOptions = { maxBytes?: number; timeoutMs?: number; maxRedirects?: number; lookup?: typeof dns.lookup; userAgent?: string };

const browserUserAgent = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

function discardBody(body: { on: (event: 'error', listener: () => void) => unknown; destroy: () => void }) {
  body.on('error', () => undefined);
  body.destroy();
}

export async function validateWebUrl(value: string, lookup: typeof dns.lookup = dns.lookup) {
  let url: URL;
  try { url = new URL(value); } catch { throw new WebIssue('INVALID_URL', 'The link is not a valid URL', false); }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) {
    throw new WebIssue('INVALID_URL', 'Only public HTTPS links without credentials or custom ports are supported', false);
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  let records: { address: string; family: number }[];
  try {
    records = isIP(hostname)
      ? [{ address: hostname, family: isIP(hostname) }]
      : await lookup(hostname, { all: true, verbatim: true }) as { address: string; family: number }[];
  } catch { throw new WebIssue('FETCH_UNAVAILABLE', 'The link host could not be resolved', true); }
  if (!records.length || records.some(({ address }) => {
    try { return ipaddr.process(address).range() !== 'unicast'; } catch { return true; }
  })) throw new WebIssue('UNSAFE_DESTINATION', 'The link resolves to a non-public address', false);
  return { url, addresses: records.map(({ address, family }) => ({ address, family: family as 4 | 6 })) };
}

async function fetchWebLinkOnce(sourceUrl: string, options: WebFetchOptions): Promise<WebResponse> {
  const maxBytes = Math.max(1, Math.min(options.maxBytes ?? 5 * 1024 * 1024, 5 * 1024 * 1024));
  const timeoutMs = Math.max(1, Math.min(options.timeoutMs ?? 15_000, 15_000));
  const maxRedirects = Math.max(0, Math.min(options.maxRedirects ?? 5, 5));
  const signal = AbortSignal.timeout(timeoutMs);
  let current = sourceUrl;
  const visited = new Set<string>();
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const { url, addresses } = await validateWebUrl(current, options.lookup);
    if (visited.has(url.href)) throw new WebIssue('REDIRECT_LIMIT', 'The link redirects in a loop', false);
    visited.add(url.href);
    const agent = new Agent({ connect: { lookup: createPinnedLookup(addresses) } });
    try {
      const response = await request(url, {
        dispatcher: agent, signal,
        headers: {
          'user-agent': options.userAgent || browserUserAgent,
          accept: 'text/html,application/xhtml+xml,text/plain,image/*;q=0.8,*/*;q=0.1',
          'accept-language': 'en-US,en;q=0.9',
          'accept-encoding': 'identity',
        },
      });
      if (response.statusCode >= 300 && response.statusCode < 400) {
        const location = response.headers.location;
        discardBody(response.body);
        if (typeof location !== 'string') throw new WebIssue('REDIRECT_LIMIT', 'Redirect has no location', false);
        if (hop === maxRedirects) throw new WebIssue('REDIRECT_LIMIT', 'The link redirects too many times', false);
        try { current = new URL(location, url).href; }
        catch { throw new WebIssue('INVALID_URL', 'Redirect target is invalid', false); }
        continue;
      }
      if (response.statusCode < 200 || response.statusCode >= 300) {
        discardBody(response.body);
        if (response.statusCode === 404) throw new WebIssue('HTTP_404', 'The page was not found', false);
        if (response.statusCode === 401 || response.statusCode === 403) throw new WebIssue('HTTP_BLOCKED', 'The page requires access or blocked the request', response.statusCode === 403);
        throw new WebIssue('FETCH_UNAVAILABLE', `The page returned HTTP ${response.statusCode}`, response.statusCode >= 500 || response.statusCode === 429);
      }
      if (response.headers['content-encoding'] && response.headers['content-encoding'] !== 'identity') {
        discardBody(response.body);
        throw new WebIssue('CONTENT_TYPE_UNSUPPORTED', 'Compressed pages are not supported', false);
      }
      const declared = Number(response.headers['content-length'] || 0);
      if (declared > maxBytes) {
        discardBody(response.body);
        throw new WebIssue('RESPONSE_TOO_LARGE', 'The page exceeds the size limit', false);
      }
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const chunk of response.body) {
        const part = Buffer.from(chunk);
        bytes += part.length;
        if (bytes > maxBytes) throw new WebIssue('RESPONSE_TOO_LARGE', 'The page exceeds the size limit', false);
        chunks.push(part);
      }
      return { finalUrl: url.href, contentType: String(response.headers['content-type'] || '').split(';')[0]!.toLowerCase(), body: Buffer.concat(chunks), status: response.statusCode, bytes };
    } catch (error) {
      if (error instanceof WebIssue) throw error;
      const code = safeNetworkCauseCode(error);
      throw new WebIssue(code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'ETIMEDOUT' ? 'FETCH_TIMEOUT' : 'FETCH_UNAVAILABLE', 'The page could not be fetched', true);
    } finally { agent.destroy(); }
  }
  throw new WebIssue('REDIRECT_LIMIT', 'The link redirects too many times', false);
}

export async function fetchWebLink(sourceUrl: string, options: WebFetchOptions = {}): Promise<WebResponse> {
  try { return await fetchWebLinkOnce(sourceUrl, options); }
  catch (error) {
    if (error instanceof WebIssue && error.code === 'HTTP_BLOCKED' && error.retryable && !options.userAgent) {
      return fetchWebLinkOnce(sourceUrl, { ...options, userAgent: 'BillowLinkCapture/1' });
    }
    throw error;
  }
}
