import { DOMParser, parseHTML } from 'linkedom';
import TurndownService from 'turndown';
import { payloadSchema, type CanonicalPayload, MAX_COMMENTS } from '../../contracts/saved-item.js';

type Identity = {
  platform: 'reddit'; objectType: 'post'; platformItemId: string;
  sourceUrl: string; canonicalUrl: string;
};

function directChild(element: Element, name: string): Element | undefined {
  return Array.from(element.children).find((child) => child.localName === name);
}

function childText(element: Element, name: string): string | undefined {
  return directChild(element, name)?.textContent?.trim() || undefined;
}

function safeUrl(value: string | null | undefined): string | undefined {
  try {
    const url = new URL(value || '');
    const hasUserInfo = url.href !== `${url.origin}${url.pathname}${url.search}${url.hash}`;
    return url.protocol === 'https:' && !hasUserInfo ? url.href : undefined;
  } catch { return undefined; }
}

function author(entry: Element) {
  const name = childText(directChild(entry, 'author') || entry, 'name')?.replace(/^\/u\//, '');
  return name && name !== '[deleted]' ? {
    name, handle: `u/${name}`, profileUrl: `https://www.reddit.com/user/${encodeURIComponent(name)}/`,
  } : undefined;
}

function timestamp(entry: Element): string | undefined {
  const value = childText(entry, 'published') || childText(entry, 'updated');
  const time = value && Date.parse(value);
  return time && Number.isFinite(time) ? new Date(time).toISOString() : undefined;
}

function content(entry: Element) {
  const html = childText(entry, 'content') || '';
  const { document } = parseHTML(`<html><body>${html}</body></html>`);
  const body = document.querySelector('.md') || document.body;
  const markdown = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-' })
    .turndown(body as unknown as HTMLElement).trim();
  return { document, markdown };
}

export function normalizeRedditFeed(identity: Identity, xml: string,
  capturedAt = new Date().toISOString()) {
  const document = new DOMParser().parseFromString(xml, 'text/xml') as unknown as Document;
  if (document.documentElement?.localName !== 'feed' ||
      document.documentElement.getAttribute('xmlns') !== 'http://www.w3.org/2005/Atom') {
    throw new Error('Reddit Atom feed is invalid');
  }
  const entries = Array.from(document.querySelectorAll('entry'));
  const post = entries.find((entry) => childText(entry, 'id') === `t3_${identity.platformItemId}`);
  const title = post && childText(post, 'title');
  if (!post || !title) throw new Error('Reddit Atom feed has no matching post');
  const postContent = content(post);
  const text = [title, postContent.markdown && postContent.markdown !== title ? postContent.markdown : null]
    .filter(Boolean).join('\n\n');
  const media: NonNullable<CanonicalPayload['media']> = [];
  for (const image of Array.from(postContent.document.querySelectorAll('img'))) {
    const sourceUrl = safeUrl(image.getAttribute('src'));
    if (!sourceUrl || !/^(?:i|preview|external-preview)\.redd\.it$/.test(new URL(sourceUrl).hostname)) continue;
    if (media.some((item) => item.sourceUrl === sourceUrl)) continue;
    media.push({ id: `feed-image-${media.length}`, type: 'image', sourceUrl,
      altText: image.getAttribute('alt') || undefined, position: media.length });
    if (media.length === 20) break;
  }
  const links: NonNullable<CanonicalPayload['links']> = [];
  for (const anchor of Array.from(postContent.document.querySelectorAll('a[href]'))) {
    if (anchor.textContent?.trim() !== '[link]') continue;
    const url = safeUrl(anchor.getAttribute('href'));
    if (url && !links.some((link) => link.url === url)) links.push({ type: 'outbound', url });
  }
  const items: NonNullable<CanonicalPayload['comments']>['items'] = [];
  for (const entry of entries) {
    const id = childText(entry, 'id');
    if (!id?.startsWith('t1_') || items.length >= MAX_COMMENTS) continue;
    const parentRef = Array.from(entry.children).find((child) => child.localName === 'in-reply-to')
      ?.getAttribute('ref');
    const parentId = parentRef?.startsWith('t1_') ? parentRef.slice(3) : undefined;
    items.push({ id: id.slice(3), parentId, author: author(entry),
      text: content(entry).markdown, createdAt: timestamp(entry), position: items.length });
  }
  const issues = [{ stage: 'comments', code: 'REDDIT_FEED_THREAD_PARTIAL',
    message: 'The public feed may omit older comments, reply relationships, and gallery or video media; open the original for those details.',
    retryable: true }];
  const payload = payloadSchema.parse({ schemaVersion: 1,
    content: { text, createdAt: timestamp(post) }, author: author(post),
    engagement: { capturedAt },
    ...(media.length ? { media } : {}), ...(links.length ? { links } : {}),
    comments: { status: 'partial', capturedCount: items.length, truncated: true, items },
    processing: { processorVersion: 1, attempts: 1, lastAttemptAt: capturedAt, issues },
  });
  const canonicalUrl = Array.from(post.children).find((child) => child.localName === 'link')
    ?.getAttribute('href');
  return { identity: { ...identity, canonicalUrl: safeUrl(canonicalUrl) || identity.canonicalUrl },
    payload, processStatus: 'partial' as const };
}
