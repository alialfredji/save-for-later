import { publicJson } from '../raw-extraction.mjs';

const HOSTS = new Set([
  'instagram.com',
  'www.instagram.com',
  'm.instagram.com',
  'instagr.am',
  'www.instagr.am',
  'ig.me',
]);
const LIMIT = 5 * 1024 * 1024;

function httpUrl(value, base) {
  try {
    const url = new URL(value, base);
    const host = url.hostname.toLowerCase();
    const local =
      !host.includes('.') ||
      host.endsWith('.local') ||
      host.endsWith('.localhost') ||
      host.includes(':') ||
      /^[\d.]+$/.test(host);
    return /^https?:$/.test(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.port &&
      !local
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export function identifyInstagramUrl(value) {
  const href = httpUrl(value);
  if (!href) return null;
  const url = new URL(href);
  if (!HOSTS.has(url.hostname)) return null;
  const parts = url.pathname.split('/').filter(Boolean);
  let objectType = 'page';
  let objectId = parts.at(-1) || null;
  let account = null;
  if (['p', 'reel', 'reels', 'tv'].includes(parts[1]) && parts[2]) {
    account = parts.shift();
  }
  if (
    ['p', 'reel', 'reels', 'tv'].includes(parts[0]) &&
    parts[1] &&
    parts[1] !== 'audio'
  ) {
    objectType =
      parts[0] === 'p' ? 'post' : parts[0] === 'tv' ? 'video' : 'reel';
    objectId = parts[1];
    url.pathname = `/${parts[0] === 'reels' ? 'reel' : parts[0]}/${objectId}/`;
  } else if (parts[0] === 'stories') {
    objectType = parts[1] === 'highlights' ? 'highlight' : 'story';
    account = parts[1] === 'highlights' ? null : parts[1];
  } else if (
    parts[0] === 'share' ||
    parts[0] === '_u' ||
    url.hostname === 'ig.me'
  ) {
    objectType = 'share';
  } else if (parts[0] === 'reels' && parts[1] === 'audio') {
    objectType = 'audio';
  } else if (parts[0] === 'explore') {
    objectType = parts[1] === 'tags' ? 'hashtag' : 'location';
  } else if (parts[0] === 'channel') {
    objectType = 'channel';
  } else if (
    parts.length === 1 &&
    !['accounts', 'direct', 'about', 'legal'].includes(parts[0])
  ) {
    objectType = 'profile';
    account = parts[0];
  } else if (parts[1] === 'live') {
    objectType = 'live';
    account = parts[0];
  }
  url.protocol = 'https:';
  if (url.hostname !== 'ig.me') url.hostname = 'www.instagram.com';
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_|igsh|stkn$|fbclid$|__a$|__d$)/i.test(key))
      url.searchParams.delete(key);
  }
  return {
    platform: 'instagram',
    objectType,
    objectId,
    account,
    canonicalUrl: url.href,
  };
}

export function canHandleInstagramUrl(value) {
  return Boolean(identifyInstagramUrl(value));
}

function decode(value = '') {
  return String(value).replace(
    /&(?:amp|quot|apos|lt|gt|#39|#x[\da-f]+|#\d+);/gi,
    (entity) => {
      const named = {
        '&amp;': '&',
        '&quot;': '"',
        '&apos;': "'",
        '&lt;': '<',
        '&gt;': '>',
        '&#39;': "'",
      };
      if (named[entity.toLowerCase()]) return named[entity.toLowerCase()];
      const n = entity.toLowerCase().startsWith('&#x')
        ? parseInt(entity.slice(3), 16)
        : parseInt(entity.slice(2), 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : entity;
    },
  );
}

function attributes(tag) {
  return Object.fromEntries(
    [...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => [
      m[1].toLowerCase(),
      decode(m[2] ?? m[3]),
    ]),
  );
}

function walk(value, visit, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 30) return;
  visit(value);
  Object.values(value).forEach((child) => walk(child, visit, depth + 1));
}

function timestamp(value) {
  if (!value) return null;
  const date = new Date(typeof value === 'number' ? value * 1000 : value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function parseInstagramPage(html, identity) {
  const meta = {};
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = attributes(match[0]);
    if (attrs.property || attrs.name)
      meta[attrs.property || attrs.name] = attrs.content;
  }
  const documents = [];
  for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    const value = match[1]
      .trim()
      .replace(/^window\._sharedData\s*=\s*/, '')
      .replace(/;$/, '');
    try {
      documents.push(JSON.parse(value));
    } catch {
      /* Executable scripts are never evaluated. */
    }
  }
  let post;
  let profile;
  let structured;
  documents.forEach((document) =>
    walk(document, (value) => {
      if (
        (value.shortcode === identity.objectId ||
          value.code === identity.objectId) &&
        (value.edge_media_to_caption ||
          value.caption ||
          value.display_url ||
          value.video_url ||
          value.carousel_media) &&
        (!post || Object.keys(value).length > Object.keys(post).length)
      )
        post = value;
      if (
        identity.objectType === 'profile' &&
        value.username?.toLowerCase() === identity.account?.toLowerCase() &&
        (!profile || Object.keys(value).length > Object.keys(profile).length)
      )
        profile = value;
      if (
        [
          'VideoObject',
          'ImageObject',
          'SocialMediaPosting',
          'ProfilePage',
        ].includes(value['@type'])
      )
        structured ||= value;
    }),
  );
  const body =
    post?.caption?.text ||
    post?.edge_media_to_caption?.edges
      ?.map((edge) => edge.node?.text || '')
      .join('\n') ||
    profile?.biography ||
    structured?.articleBody ||
    structured?.caption ||
    structured?.description ||
    meta['og:description'] ||
    meta.description ||
    '';
  const owner = post?.owner || post?.user || profile;
  const title =
    structured?.headline ||
    structured?.name ||
    meta['og:title'] ||
    (body ? body.slice(0, 180) : null);
  const author =
    owner?.full_name || owner?.username || structured?.author?.name || null;
  const media = [];
  const add = (kind, url, data = {}) => {
    const remoteUrl = httpUrl(url);
    if (remoteUrl && !media.some((entry) => entry.remoteUrl === remoteUrl))
      media.push({ kind, position: media.length, remoteUrl, ...data });
  };
  const nodes =
    post?.edge_sidecar_to_children?.edges?.map((edge) => edge.node) ||
    post?.carousel_media ||
    (post ? [post] : []);
  for (const node of nodes) {
    const thumbnail = httpUrl(
      node.display_url || node.image_versions2?.candidates?.[0]?.url,
    );
    const video = node.video_url || node.video_versions?.[0]?.url;
    add(video ? 'video' : 'image', video || thumbnail, {
      id: node.id || node.pk || null,
      thumbnailUrl: thumbnail,
      width: node.dimensions?.width || node.original_width || null,
      height: node.dimensions?.height || node.original_height || null,
      altText: node.accessibility_caption || null,
      durationSeconds: node.video_duration || null,
    });
  }
  if (!media.length) {
    add(
      'video',
      structured?.contentUrl || meta['og:video:secure_url'] || meta['og:video'],
      { thumbnailUrl: httpUrl(structured?.thumbnailUrl || meta['og:image']) },
    );
    if (!media.length)
      add(
        'image',
        structured?.image?.url || structured?.image || meta['og:image'],
      );
  }
  // Public embed pages sometimes expose media only as escaped JSON properties.
  if (!post) {
    for (const match of html.matchAll(
      /"(display_url|video_url)"\s*:\s*("(?:\\.|[^"\\])*")/g,
    )) {
      try {
        add(match[1] === 'video_url' ? 'video' : 'image', JSON.parse(match[2]));
      } catch {
        /* malformed source */
      }
    }
  }
  const relations = [
    ...new Set(
      (body.match(/https?:\/\/[^\s<>"']+/g) || [])
        .map((url) => httpUrl(url.replace(/[),.!]+$/, '')))
        .filter(Boolean),
    ),
  ].map((url) => ({ type: 'linked_page', canonicalUrl: url }));
  if (profile?.external_url && httpUrl(profile.external_url))
    relations.push({
      type: 'linked_page',
      canonicalUrl: httpUrl(profile.external_url),
    });
  const stats = Object.fromEntries(
    Object.entries({
      likes:
        post?.edge_media_preview_like?.count ??
        post?.edge_liked_by?.count ??
        post?.like_count,
      comments:
        post?.edge_media_to_comment?.count ??
        post?.edge_media_to_parent_comment?.count ??
        post?.comment_count,
      views: post?.video_view_count ?? post?.play_count,
      followers: profile?.edge_followed_by?.count ?? profile?.follower_count,
    }).filter(([, value]) => value !== undefined),
  );
  const transcriptText =
    typeof structured?.transcript === 'string' ? structured.transcript : null;
  const genericPage =
    /^(instagram|login|log in|sign up|audio on instagram)(?:\s*[•|–-].*)?$/i.test(
      title?.trim() || '',
    ) ||
    /^(create an account or log in to instagram|welcome back to instagram)/i.test(
      body,
    );
  const useful = Boolean(
    post || profile || (!genericPage && (title || body || media.length)),
  );
  return {
    useful,
    content: {
      title,
      author,
      authorHandle: owner?.username || identity.account || null,
      authorUrl: owner?.username
        ? `https://www.instagram.com/${encodeURIComponent(owner.username)}/`
        : null,
      body,
      publishedAt: timestamp(
        post?.taken_at_timestamp ||
          post?.taken_at ||
          structured?.uploadDate ||
          structured?.datePublished,
      ),
      durationSeconds: post?.video_duration || null,
      stats,
    },
    media,
    relations,
    transcript: transcriptText
      ? {
          state: 'complete',
          engine: 'instagram_public_page',
          text: transcriptText,
          segments: [],
        }
      : {
          state:
            media.some((m) => m.kind === 'video') ||
            ['reel', 'video', 'story', 'live'].includes(identity.objectType)
              ? 'unavailable'
              : 'not_applicable',
          reason:
            'No public transcript exposed; media transcription requires a separate local job.',
          text: '',
          segments: [],
        },
    canonicalUrl: identifyInstagramUrl(meta['og:url'])?.canonicalUrl,
    // Retain public source facts, not full HTML, session data, or credentials.
    raw: {
      metadata: Object.fromEntries(
        Object.entries(meta).filter(([key]) =>
          /^(og:|description$|author$)/.test(key),
        ),
      ),
      postId: post?.id || post?.pk || null,
      shortcode: post?.shortcode || post?.code || null,
      mediaIds: nodes.map((node) => node.id || node.pk).filter(Boolean),
      structuredType: structured?.['@type'] || null,
      post: publicJson(post || null),
      profile: publicJson(profile || null),
      structured: publicJson(structured || null),
    },
  };
}

async function fetchPage(url, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    let current = url;
    for (let redirects = 0; redirects <= 5; redirects += 1) {
      if (!canHandleInstagramUrl(current))
        throw new Error('Instagram redirected outside supported public hosts.');
      const response = await fetchImpl(current, {
        signal: controller.signal,
        credentials: 'omit',
        redirect: 'manual',
        headers: { Accept: 'text/html', 'Accept-Language': 'en-US,en;q=0.9' },
      });
      if (response.status >= 300 && response.status < 400) {
        current = httpUrl(response.headers.get('location'), current);
        continue;
      }
      if (!response.ok)
        throw new Error(
          `Instagram returned HTTP ${response.status}. Public content may be unavailable.`,
        );
      if (response.url && !canHandleInstagramUrl(response.url))
        throw new Error('Unexpected Instagram response host.');
      if (Number(response.headers.get('content-length')) > LIMIT)
        throw new Error('Instagram response exceeds the capture limit.');
      const html = await response.text();
      if (html.length > LIMIT)
        throw new Error('Instagram response exceeds the capture limit.');
      return { html, url: response.url || current };
    }
    throw new Error('Instagram redirect limit exceeded.');
  } finally {
    clearTimeout(timer);
  }
}

export async function enrichInstagramUrl(value, options = {}) {
  let identity = identifyInstagramUrl(value);
  if (!identity) throw new Error('Invalid Instagram URL.');
  const fetchImpl = options.fetchImpl || fetch;
  const sources = [];
  const warnings = [];
  let resolvedUrl = identity.canonicalUrl;
  try {
    const page = await fetchPage(identity.canonicalUrl, fetchImpl);
    resolvedUrl = page.url;
    const resolved = identifyInstagramUrl(page.url);
    if (
      resolved &&
      !/\/(accounts|challenge)\//.test(new URL(page.url).pathname)
    )
      identity = resolved;
    const parsed = parseInstagramPage(page.html, identity);
    const canonical = identifyInstagramUrl(parsed.canonicalUrl);
    if (
      canonical &&
      canonical.objectId &&
      !['page', 'share'].includes(canonical.objectType)
    )
      identity = canonical;
    sources.push({ ...parsed, source: 'public_page' });
  } catch (error) {
    warnings.push(error.message);
  }
  if (['post', 'reel', 'video'].includes(identity.objectType)) {
    try {
      const page = await fetchPage(
        `${new URL(identity.canonicalUrl).origin}${new URL(identity.canonicalUrl).pathname}embed/captioned/`,
        fetchImpl,
      );
      sources.push({
        ...parseInstagramPage(page.html, identity),
        source: 'public_embed',
      });
    } catch (error) {
      warnings.push(error.message);
    }
  }
  const available = sources.filter((source) => source.useful);
  if (!available.length) {
    const error = new Error(
      warnings.join(' ') ||
        'Instagram did not expose public content. The saved link is safe; retry later. Private, expired, or login-only content cannot be read anonymously.',
    );
    error.code = 'instagram_public_content_unavailable';
    throw error;
  }
  const richest = available.reduce((best, source) =>
    source.media.length > best.media.length ? source : best,
  );
  const content = Object.assign(
    {},
    ...[...available]
      .reverse()
      .map((source) =>
        Object.fromEntries(
          Object.entries(source.content).filter(
            ([, value]) => value !== null && value !== '',
          ),
        ),
      ),
  );
  content.stats = Object.assign(
    {},
    ...available.map((source) => source.content.stats),
  );
  const relations = [
    ...new Map(
      available
        .flatMap((source) => source.relations)
        .map((relation) => [relation.canonicalUrl, relation]),
    ).values(),
  ];
  return {
    identity,
    resolvedUrl,
    content,
    media: richest.media,
    relations,
    transcript:
      available.find((source) => source.transcript.state === 'complete')
        ?.transcript || richest.transcript,
    warnings: [
      ...warnings,
      'Public extraction may omit carousel slides, comments, statistics, or expiring media. Remote media is not archived.',
    ],
    extractor: {
      name: 'instagram',
      version: 1,
      source: 'public_page_and_embed',
      capturedAt: new Date().toISOString(),
      raw: sources.map((source) => ({ source: source.source, ...source.raw })),
    },
  };
}
