import { payloadSchema, type CanonicalPayload, MAX_COMMENTS } from '../../contracts/saved-item.js';

type Thing = { kind?: string; data?: Record<string, any> };
type Listing = { data?: { children?: Thing[] } };
type Identity = { platform: 'reddit'; objectType: 'post'; platformItemId: string; sourceUrl: string; canonicalUrl: string };
type Issue = { stage: string; code: string; message: string; retryable: boolean };

const MAX_DEPTH = 32;
const MAX_MEDIA = 20;

function string(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function date(value: unknown): string | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? new Date(value * 1000).toISOString() : undefined;
}

function decode(value: unknown): string | undefined {
  return string(value)?.replace(/&(?:amp|quot|apos|lt|gt);/g, (entity) =>
    ({ '&amp;': '&', '&quot;': '"', '&apos;': "'", '&lt;': '<', '&gt;': '>' })[entity] || entity);
}

function httpsUrl(value: unknown): string | undefined {
  try {
    const url = new URL(decode(value) || '');
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined;
  } catch { return undefined; }
}

function redditMediaUrl(value: unknown): string | undefined {
  const href = httpsUrl(value);
  if (!href) return undefined;
  const host = new URL(href).hostname.toLowerCase();
  return ['i.redd.it', 'preview.redd.it', 'external-preview.redd.it', 'v.redd.it'].includes(host) ? href : undefined;
}

function mediaFrom(post: Record<string, any>) {
  const media: NonNullable<CanonicalPayload['media']> = [];
  const gallery = post.gallery_data?.items;
  if (Array.isArray(gallery)) {
    for (const entry of gallery.slice(0, MAX_MEDIA)) {
      const item = post.media_metadata?.[entry.media_id];
      const source = item?.s;
      const sourceUrl = redditMediaUrl(source?.u);
      if (!sourceUrl) continue;
      media.push({ id: String(entry.media_id), type: 'image', sourceUrl,
        width: count(source?.x), height: count(source?.y),
        altText: string(entry.caption) || string(entry.outbound_url), position: media.length });
    }
  } else if (post.post_hint === 'image' && redditMediaUrl(post.url)) {
    media.push({ id: String(post.id), type: 'image', sourceUrl: redditMediaUrl(post.url), position: 0 });
  }
  const video = post.secure_media?.reddit_video || post.media?.reddit_video;
  if (video && redditMediaUrl(video.fallback_url)) {
    media.push({ id: `${post.id}-video`, type: 'video', sourceUrl: redditMediaUrl(video.fallback_url),
      thumbnailSourceUrl: redditMediaUrl(post.preview?.images?.[0]?.source?.url),
      width: count(video.width), height: count(video.height),
      durationSeconds: count(video.duration), position: media.length });
  }
  return media;
}

function commentAuthor(data: Record<string, any>) {
  const name = string(data.author);
  if (!name || name === '[deleted]') return undefined;
  return { name, handle: `u/${name}`, profileUrl: `https://www.reddit.com/user/${encodeURIComponent(name)}/` };
}

export function normalizeRedditOEmbed(identity: Identity, value: unknown,
  capturedAt = new Date().toISOString(), feedIssue = 'REDDIT_PREVIEW_ONLY') {
  const embed = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const title = decode(embed.title);
  if (string(embed.provider_name)?.toLowerCase() !== 'reddit' || !title)
    throw new Error('Reddit public preview is invalid');
  const name = string(embed.author_name);
  const payload = payloadSchema.parse({
    schemaVersion: 1,
    content: { text: title },
    ...(name ? { author: commentAuthor({ author: name }) } : {}),
    processing: { processorVersion: 1, attempts: 1, lastAttemptAt: capturedAt,
      issues: [{ stage: 'extraction', code: feedIssue,
        message: feedIssue === 'REDDIT_FEED_RATE_LIMITED'
          ? 'Reddit rate-limited the public feed. Only a title and author were available; retry missing context later.'
          : 'The public feed was unavailable. Only a title and author were available; retry missing context later.',
        retryable: true }] },
  });
  return { identity, payload, processStatus: 'partial' as const };
}

export function normalizeRedditListing(identity: Identity, listings: unknown, expanded: Thing[] = [],
  expansionIssue?: Issue, capturedAt = new Date().toISOString()) {
  if (!Array.isArray(listings) || listings.length < 2) throw new Error('Reddit API response has no post and comments listings');
  const post = (listings[0] as Listing)?.data?.children?.[0]?.data;
  if (!post || String(post.id).toLowerCase() !== identity.platformItemId || !string(post.title))
    throw new Error('Reddit API post identity or title is invalid');
  const canonicalUrl = `https://www.reddit.com/comments/${identity.platformItemId}/`;
  const issues: Issue[] = expansionIssue ? [expansionIssue] : [];
  const body = string(post.selftext);
  const text = [post.title, body && body !== post.title ? body : null].filter(Boolean).join('\n\n');
  const media = mediaFrom(post);
  const outbound = httpsUrl(post.url);
  const links: NonNullable<CanonicalPayload['links']> = [];
  if (outbound && !new URL(outbound).hostname.endsWith('reddit.com') && !media.some((entry) => entry.sourceUrl === outbound)) {
    links.push({ type: 'outbound', url: outbound });
  }
  const roots = (listings[1] as Listing)?.data?.children;
  if (!Array.isArray(roots)) throw new Error('Reddit API comment listing is invalid');
  const items: NonNullable<CanonicalPayload['comments']>['items'] = [];
  const seen = new Set<string>();
  const expandedByParent = new Map<string, Thing[]>();
  const expandedById = new Map(expanded.filter((thing) => thing.kind === 't1' && string(thing.data?.id))
    .map((thing) => [String(thing.data?.id), thing]));
  for (const thing of expanded) {
    const parent = string(thing.data?.parent_id);
    if (parent) expandedByParent.set(parent, [...(expandedByParent.get(parent) || []), thing]);
  }
  let continuation = false;
  function visit(things: Thing[], parentId: string | null, depth: number) {
    if (depth > MAX_DEPTH) { continuation = true; return; }
    for (const thing of things) {
      if (thing.kind === 'more') {
        const children = thing.data?.children;
        if (!Array.isArray(children)) { continuation = true; continue; }
        for (const childId of children) {
          const child = expandedById.get(String(childId));
          if (child) visit([child], parentId, depth);
          else continuation = true;
        }
        continue;
      }
      if (thing.kind !== 't1' || !thing.data) continue;
      const data = thing.data;
      const id = string(data.id);
      if (!id || seen.has(id)) continue;
      if (items.length >= MAX_COMMENTS) { continuation = true; return; }
      seen.add(id);
      items.push({ id, parentId, author: commentAuthor(data), text: string(data.body) || '',
        createdAt: date(data.created_utc), position: items.length });
      const replies = data.replies?.data?.children;
      if (Array.isArray(replies)) visit(replies, id, depth + 1);
      const added = expandedByParent.get(`t1_${id}`);
      if (added) visit(added, id, depth + 1);
    }
  }
  visit(roots, null, 0);
  const addedRoot = expandedByParent.get(`t3_${identity.platformItemId}`);
  if (addedRoot) visit(addedRoot, null, 0);
  const reportedCount = count(post.num_comments);
  const truncated = continuation || Boolean(expansionIssue) || (reportedCount !== undefined && items.length < reportedCount);
  if (truncated && !expansionIssue) issues.push({ stage: 'comments', code: 'REDDIT_THREAD_TRUNCATED',
    message: 'The visible comment tree could not be exhausted within capture limits.', retryable: false });
  const score = typeof post.score === 'number' && Number.isSafeInteger(post.score) ? post.score : undefined;
  const payload = payloadSchema.parse({
    schemaVersion: 1,
    content: { text, createdAt: date(post.created_utc) },
    author: commentAuthor(post),
    engagement: { ...(reportedCount !== undefined ? { comments: reportedCount } : {}),
      ...(score !== undefined ? { score } : {}), capturedAt },
    ...(media.length ? { media } : {}),
    comments: { status: truncated ? 'partial' : 'complete', capturedCount: items.length,
      reportedCount, truncated, items },
    ...(links.length ? { links } : {}),
    processing: { processorVersion: 1, attempts: 1, lastAttemptAt: capturedAt, issues },
  });
  return { identity: { ...identity, canonicalUrl }, payload,
    processStatus: truncated ? 'partial' as const : 'complete' as const };
}
