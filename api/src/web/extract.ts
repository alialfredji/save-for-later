import { load } from 'cheerio';
import { DefuddleClass } from 'defuddle/node';
import { parseHTML } from 'linkedom';
import type { CanonicalPayload } from '../contracts/saved-item.js';
import { WebIssue, type WebResponse } from './fetch.js';

const clean = (value: unknown, limit: number) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit) : '';
const absolute = (value: string | undefined, base: string) => {
  if (!value) return null;
  try {
    const url = new URL(value, base);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && url.href.length <= 4096 ? url.href : null;
  } catch { return null; }
};
const iso = (value: unknown) => {
  const date = typeof value === 'string' ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
};
const supportedImageUrl = (value: string) => !/\.(?:svg|ico)(?:[?#]|$)/i.test(value);

function matchesImageType(type: string, body: Buffer) {
  if (type === 'image/jpeg') return body.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  if (type === 'image/png') return body.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (type === 'image/gif') return ['GIF87a', 'GIF89a'].includes(body.subarray(0, 6).toString('ascii'));
  if (type === 'image/webp') return body.toString('ascii', 0, 4) === 'RIFF' && body.toString('ascii', 8, 12) === 'WEBP';
  if (type === 'image/avif') return body.toString('ascii', 4, 12).includes('ftypavif');
  return false;
}

type Extraction = { canonicalUrl: string; payload: CanonicalPayload; status: 'complete' | 'partial'; issues?: NonNullable<CanonicalPayload['processing']>['issues'] };

export function extractWebContent(response: WebResponse): Extraction {
  const url = response.finalUrl;
  const site = new URL(url).hostname;
  const type = response.contentType;
  if (type.startsWith('image/')) {
    if (!matchesImageType(type, response.body)) throw new WebIssue('CONTENT_TYPE_UNSUPPORTED', 'The image bytes do not match a supported image type', false);
    return {
      canonicalUrl: url, status: 'complete',
      payload: { schemaVersion: 1, content: { title: site, siteName: site }, media: [{ id: 'image-1', type: 'image', sourceUrl: url, position: 0 }] },
    };
  }
  if (type === 'text/plain') {
    if (response.body.includes(0)) throw new WebIssue('CONTENT_TYPE_UNSUPPORTED', 'This resource is not plain text', false);
    const text = clean(response.body.toString('utf8'), 100_000);
    if (!text) throw new WebIssue('CONTENT_NOT_FOUND', 'The text resource is empty', false);
    return { canonicalUrl: url, status: 'complete', payload: { schemaVersion: 1, content: { title: site, siteName: site, text } } };
  }
  if (!['text/html', 'application/xhtml+xml'].includes(type) || response.body.includes(0) || !/<[a-z][a-z0-9:-]*[\s/>]/i.test(response.body.subarray(0, 512).toString('utf8'))) {
    throw new WebIssue('CONTENT_TYPE_UNSUPPORTED', 'This resource is not a supported HTML page, image, or plain text', false);
  }
  const html = response.body.toString('utf8');
  if ((html.match(/<\w+[\s/>]/g) || []).length > 50_000) throw new WebIssue('RESPONSE_TOO_LARGE', 'The page contains too many elements', false);
  let $;
  try { $ = load(html); } catch { throw new WebIssue('HTML_PARSE_FAILED', 'The page could not be parsed', false); }
  let readable: ReturnType<DefuddleClass['parse']> | null = null;
  try {
    const { document } = parseHTML(html);
    Object.defineProperty(document, 'location', { value: { href: url } });
    // Only parse the supplied HTML. Async extractors may fetch other URLs without our SSRF checks.
    readable = new DefuddleClass(document as unknown as Document, { url, useAsync: false }).parse();
  } catch { /* Keep the basic parser as a fallback. */ }
  const meta = (key: string) => clean($(`meta[property="${key}"], meta[name="${key}"]`).first().attr('content'), 50_000);
  const jsonLd: Record<string, unknown>[] = [];
  $('script[type="application/ld+json"]').slice(0, 10).each((_, element) => {
    try {
      const parsed = JSON.parse($(element).html() || 'null');
      const entries = Array.isArray(parsed) ? parsed : [parsed];
      for (const entry of entries) {
        if (entry && typeof entry === 'object') jsonLd.push(...(Array.isArray(entry['@graph']) ? entry['@graph'] : [entry]));
      }
    } catch { /* Ignore invalid structured data. */ }
  });
  const article = jsonLd.find((entry) => /Article|NewsArticle|BlogPosting/i.test(String(entry['@type'] || '')));
  const product = jsonLd.find((entry) => /Product/i.test(String(entry['@type'] || '')));
  const structured = article || product;
  const title = clean(structured?.headline || structured?.name, 10_000) || clean(readable?.title, 10_000) || meta('og:title') || meta('twitter:title') || clean($('title').first().text(), 10_000);
  const description = clean(readable?.description, 50_000) || clean(structured?.description, 50_000) || meta('og:description') || meta('description') || meta('twitter:description');
  const siteName = clean(readable?.site, 2_000) || meta('og:site_name') || site;
  const authorValue = article?.author;
  const authorObject = Array.isArray(authorValue) ? authorValue[0] : authorValue;
  const authorName = clean(readable?.author, 2_000) || clean(typeof authorObject === 'object' && authorObject !== null ? (authorObject as Record<string, unknown>).name : authorObject, 2_000) || clean($('meta[name="author"]').attr('content'), 2_000);
  const date = iso(readable?.published) || iso(article?.datePublished || meta('article:published_time'));
  const canonicalUrl = absolute($('link[rel="canonical"]').first().attr('href'), url) || url;
  const imageValues = [readable?.image, structured?.image, meta('og:image'), meta('twitter:image')].flatMap((value) => Array.isArray(value) ? value : [value]);
  const images: string[] = [];
  for (const candidate of imageValues) {
    const raw = typeof candidate === 'object' && candidate !== null ? (candidate as Record<string, unknown>).url : candidate;
    const image = absolute(typeof raw === 'string' ? raw : undefined, url);
    if (image && supportedImageUrl(image) && !images.includes(image)) images.push(image);
  }
  $('script,style,noscript,nav,header,footer,form,aside,[hidden],[aria-hidden="true"],.cookie-banner,.cookie-consent').remove();
  let main = $('article').first().length ? $('article').first() : $('main').first();
  if (!main.length) {
    let bestScore = 0;
    $('section,div').slice(0, 500).each((_, element) => {
      const candidate = $(element);
      const paragraphs = candidate.find('p').length;
      const length = candidate.text().trim().length;
      const linked = candidate.find('a').text().trim().length;
      const score = paragraphs >= 2 ? length - linked * 2 : 0;
      if (score > bestScore && score > 400) { main = candidate; bestScore = score; }
    });
  }
  if (!main.length) main = $('body').first();
  let content$ = readable?.content ? load(readable.content) : $;
  let contentMain = readable?.content ? content$('body') : main;
  const textOf = () => {
    contentMain.find('h1,h2,h3,h4,p,li,blockquote,br,tr,pre').each((_, element) => { content$(element).prepend('\n'); });
    return contentMain.text().split('\n').map((line) => clean(line, 100_000)).filter(Boolean).join('\n').slice(0, 100_000);
  };
  let body = textOf();
  if (body.length < 30 && readable?.content) {
    content$ = $;
    contentMain = main;
    body = textOf();
  }
  contentMain.find('img').each((_, element) => {
    const image = absolute(content$(element).attr('src'), url);
    if (image && supportedImageUrl(image) && !images.includes(image) && images.length < 10) images.push(image);
  });
  const links: NonNullable<CanonicalPayload['links']> = [];
  contentMain.find('a[href]').each((_, element) => {
    if (links.length >= 100) return;
    const href = absolute(content$(element).attr('href'), url);
    if (href && href !== canonicalUrl && !links.some((link) => link.url === href)) links.push({ type: 'outbound', url: href, title: clean(content$(element).text(), 10_000) || null });
  });
  $('link[rel="alternate"][type="application/json+oembed"]').slice(0, 1).each((_, element) => {
    const href = absolute($(element).attr('href'), url);
    if (href && !links.some((link) => link.url === href)) links.push({ type: 'oembed', url: href });
  });
  const content = {
    ...(title ? { title } : {}), ...(description ? { description } : {}),
    ...(body ? { text: body } : {}), siteName,
    ...(date ? { createdAt: date } : {}),
    ...(clean($('html').attr('lang'), 64) ? { language: clean($('html').attr('lang'), 64) } : {}),
  };
  if (!title && !description && !body) throw new WebIssue('CONTENT_NOT_FOUND', 'The page has no readable public content', false);
  const accessLimited = /(?:sign in|log in|subscribe to read)/i.test(body.slice(0, 1500));
  const partial = !body || accessLimited || /enable javascript/i.test(body.slice(0, 1500));
  const issues = partial ? [{ stage: 'content', code: accessLimited ? 'LOGIN_REQUIRED' : 'CONTENT_NOT_FOUND',
    message: accessLimited ? 'The page requires a login or subscription for full content' : 'The page did not expose a readable body', retryable: false }] : [];
  return {
    canonicalUrl, status: partial ? 'partial' : 'complete', issues,
    payload: {
      schemaVersion: 1, content,
      ...(authorName ? { author: { name: authorName } } : {}),
      ...(images.length ? { media: images.map((sourceUrl, position) => ({ id: `image-${position + 1}`, type: 'image', sourceUrl, position })) } : {}),
      ...(links.length ? { links } : {}),
    },
  };
}
