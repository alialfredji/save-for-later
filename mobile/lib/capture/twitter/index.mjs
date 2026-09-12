const VERSION = 'twitter-v1';
const PLATFORM_HOSTS = new Set([
  'x.com',
  'www.x.com',
  'mobile.x.com',
  'twitter.com',
  'www.twitter.com',
  'mobile.twitter.com',
  'm.twitter.com',
  'fxtwitter.com',
  'fixupx.com',
]);
const API_HOSTS = new Set([
  'cdn.syndication.twimg.com',
  'api.fxtwitter.com',
  'publish.twitter.com',
]);
const REDIRECT_HOSTS = new Set([
  't.co',
  'x.com',
  'www.x.com',
  'mobile.x.com',
  'twitter.com',
  'www.twitter.com',
  'mobile.twitter.com',
  'm.twitter.com',
]);

export function identifyTwitterUrl(value) {
  try {
    const url = new URL(value);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.port ||
      (!PLATFORM_HOSTS.has(url.hostname) && url.hostname !== 't.co')
    )
      return null;
    const status = url.pathname.match(
      /^\/(?:[\w]+\/status(?:es)?|i\/web\/status)\/(\d+)(?:\/|$)/,
    );
    const article = url.pathname.match(/^\/i\/article\/(\d+)/);
    const profile = url.pathname.match(/^\/([\w]{1,15})\/?$/);
    const objectType =
      url.hostname === 't.co'
        ? 'redirect'
        : status
          ? 'post'
          : article
            ? 'article'
            : profile &&
                ![
                  'home',
                  'search',
                  'explore',
                  'settings',
                  'messages',
                  'compose',
                  'intent',
                  'i',
                ].includes(profile[1])
              ? 'profile'
              : url.pathname.includes('/spaces/')
                ? 'space'
                : 'page';
    const objectId =
      status?.[1] ||
      article?.[1] ||
      (objectType === 'profile' ? profile[1] : null);
    const username = status ? url.pathname.split('/')[1] : profile?.[1];
    url.protocol = 'https:';
    url.hash = '';
    if (url.hostname !== 't.co') url.hostname = 'x.com';
    for (const key of [...url.searchParams.keys()])
      if (
        /^utm_/i.test(key) ||
        ['s', 't', 'ref_src', 'ref_url', 'cxt'].includes(key)
      )
        url.searchParams.delete(key);
    if (status) {
      url.pathname = `/${username === 'i' ? 'i/web' : username}/status/${objectId}`;
      url.search = '';
    }
    if (article) {
      url.pathname = `/i/article/${objectId}`;
      url.search = '';
    }
    return {
      platform: 'twitter',
      objectType,
      objectId,
      canonicalUrl: url.toString(),
    };
  } catch {
    return null;
  }
}

export const canHandleTwitterUrl = (value) =>
  Boolean(identifyTwitterUrl(value));

async function resolveTwitterShortUrl(value, options) {
  let current = safeUrl(value, REDIRECT_HOSTS);
  if (!current) throw new Error('Unsafe X short-link URL');
  const controller = new AbortController();
  const timeout = Math.min(
    Math.max(Number(options.timeoutMs) || 12000, 1),
    12000,
  );
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    for (let hop = 0; hop < 6; hop += 1) {
      const known = identifyTwitterUrl(current);
      // A validated post/profile destination can use the public API directly.
      // Do not let a login-gated final HTML page block its public metadata.
      if (
        known &&
        ['post', 'profile', 'article', 'space'].includes(known.objectType)
      )
        return known.canonicalUrl;
      const response = await (options.fetch || globalThis.fetch)(current, {
        signal: controller.signal,
        credentials: 'omit',
        redirect: 'manual',
        headers: { Accept: 'text/html' },
      });
      if (response.url && !safeUrl(response.url, REDIRECT_HOSTS))
        throw new Error('X short link returned an unsupported response host');
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location)
          throw new Error('X short-link redirect is missing a Location header');
        const next = safeUrl(new URL(location, current).href, REDIRECT_HOSTS);
        if (!next)
          throw new Error(
            'X short link redirected to an unsupported destination',
          );
        current = next;
        continue;
      }
      if (!response.ok)
        throw new Error(
          `X short-link request returned HTTP ${response.status}`,
        );
      const final = identifyTwitterUrl(response.url || current);
      if (final && final.objectType !== 'redirect') return final.canonicalUrl;
      throw new Error('Short link did not resolve to an X post or profile');
    }
    const final = identifyTwitterUrl(current);
    if (
      final &&
      ['post', 'profile', 'article', 'space'].includes(final.objectType)
    )
      return final.canonicalUrl;
    throw new Error('X short-link redirect limit exceeded');
  } finally {
    clearTimeout(timer);
  }
}

function safeUrl(value, hosts) {
  try {
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      (hosts && !hosts.has(url.hostname))
    )
      return null;
    if (
      !url.hostname.includes('.') ||
      /^(?:\d+\.|\[)/.test(url.hostname) ||
      /\.(?:local|localhost|internal|test|invalid)$/.test(url.hostname)
    )
      return null;
    return url.toString();
  } catch {
    return null;
  }
}

function text(value) {
  return String(value || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

// Keep selected public objects debuggable without persisting auth/session fields
// or token-bearing URLs supplied by a remote response.
function sanitize(value, depth = 0) {
  if (depth > 12) return null;
  if (typeof value === 'string') {
    return value
      .slice(0, 100000)
      .replace(/https?:\/\/[^\s<>"']+/g, (candidate) => {
        try {
          const url = new URL(candidate);
          url.username = '';
          url.password = '';
          for (const key of [...url.searchParams.keys()])
            if (
              /token|secret|auth|cookie|session|signature|credential|api.?key/i.test(
                key,
              )
            )
              url.searchParams.set(key, '[redacted]');
          return url.toString();
        } catch {
          return candidate;
        }
      });
  }
  if (Array.isArray(value))
    return value.slice(0, 500).map((entry) => sanitize(entry, depth + 1));
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .filter(
          ([key]) =>
            !/token|secret|auth|cookie|session|credential|signature|api.?key/i.test(
              key,
            ),
        )
        .slice(0, 200)
        .map(([key, entry]) => [key, sanitize(entry, depth + 1)]),
    );
  return value;
}

async function requestJson(url, options) {
  if (!safeUrl(url, API_HOSTS)) throw new Error('Untrusted X capture endpoint');
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    options.timeoutMs || 12000,
  );
  try {
    const response = await (options.fetch || globalThis.fetch)(url, {
      signal: controller.signal,
      credentials: 'omit',
      redirect: 'error',
      headers: { Accept: 'application/json' },
    });
    if (Number(response.headers.get('content-length')) > 2000000)
      throw new Error('X response exceeds 2 MB');
    const raw = await response.text();
    if (raw.length > 2000000) throw new Error('X response exceeds 2 MB');
    const result = JSON.parse(raw);
    if (!response.ok)
      throw Object.assign(
        new Error(`Public X source returned HTTP ${response.status}`),
        {
          sourceData: result,
        },
      );
    if (result.code && result.code !== 200)
      throw Object.assign(
        new Error(`Public X source returned code ${result.code}`),
        {
          sourceData: result,
        },
      );
    return result;
  } finally {
    clearTimeout(timer);
  }
}

const IMAGE_HOSTS = new Set(['pbs.twimg.com', 'abs.twimg.com']);
const VIDEO_HOSTS = new Set(['video.twimg.com']);

function mediaEntries(post) {
  const entries = post.media?.all ||
    post.mediaDetails || [
      ...(post.media?.photos || post.photos || []),
      ...(post.media?.videos || []),
    ];
  return entries
    .map((entry, index) => {
      const kind =
        entry.type === 'photo' || (!entry.type && !entry.video_info)
          ? 'image'
          : entry.type === 'animated_gif' || entry.type === 'gif'
            ? 'gif'
            : 'video';
      const thumbnailUrl = safeUrl(
        entry.thumbnail_url || entry.media_url_https || entry.media_url,
        IMAGE_HOSTS,
      );
      if (kind === 'image') {
        const remoteUrl = safeUrl(
          entry.url || entry.media_url_https || entry.media_url,
          IMAGE_HOSTS,
        );
        return remoteUrl
          ? {
              kind,
              remoteUrl,
              position: index,
              width: entry.width || entry.original_info?.width,
              height: entry.height || entry.original_info?.height,
              altText: entry.altText || entry.ext_alt_text || '',
              source: 'x_public_media',
            }
          : null;
      }
      const variants = (
        entry.formats ||
        entry.variants ||
        entry.video_info?.variants ||
        []
      )
        .filter(
          (variant) =>
            safeUrl(variant.url, VIDEO_HOSTS) &&
            (variant.container === 'mp4' ||
              variant.content_type === 'video/mp4' ||
              /\.mp4(?:\?|$)/.test(variant.url)),
        )
        .sort((a, b) => (a.bitrate || Infinity) - (b.bitrate || Infinity));
      const remoteUrl = variants[0]?.url || safeUrl(entry.url, VIDEO_HOSTS);
      return {
        kind,
        remoteUrl,
        thumbnailUrl,
        position: index,
        durationSeconds:
          entry.duration ||
          (entry.video_info?.duration_millis
            ? entry.video_info.duration_millis / 1000
            : undefined),
        variants: variants.map(({ url, bitrate }) => ({ url, bitrate })),
        source: 'x_public_media',
        availability: remoteUrl ? 'available' : 'unavailable',
      };
    })
    .filter(Boolean);
}

function articleChild(article, author) {
  const entities = article.content?.entityMap || {};
  const body =
    (article.content?.blocks || [])
      .map((block) => {
        if (block.type === 'atomic')
          return (block.entityRanges || [])
            .map((range) => text(entities[range.key]?.value?.data?.markdown))
            .filter(Boolean)
            .join('\n');
        return text(block.text);
      })
      .filter(Boolean)
      .join('\n\n') || text(article.content?.text || article.text || '');
  const identity = {
    platform: 'twitter',
    objectType: 'article',
    objectId: String(article.id),
    canonicalUrl: `https://x.com/i/article/${article.id}`,
  };
  const images = [article.cover_media, ...(article.media_entities || [])]
    .map((item) => ({
      id: item?.media_id || item?.id,
      remoteUrl: safeUrl(item?.media_info?.original_img_url, IMAGE_HOSTS),
      width: item?.media_info?.original_img_width,
      height: item?.media_info?.original_img_height,
    }))
    .filter((item) => item.remoteUrl)
    .filter(
      (item, index, all) =>
        all.findIndex((other) => other.remoteUrl === item.remoteUrl) === index,
    )
    .slice(0, 50)
    .map((item, position) => ({ ...item, kind: 'image', position }));
  const links = [
    ...new Set(
      Object.values(entities)
        .map((entity) => safeUrl(entity?.value?.data?.url))
        .filter(Boolean),
    ),
  ].slice(0, 50);
  return {
    state: body ? 'complete' : 'partial',
    identity,
    content: {
      title: text(article.title),
      body: body || text(article.preview_text),
      author,
      publishedAt: article.created_at,
      modifiedAt: article.modified_at,
      raw: sanitize(article),
    },
    media: images,
    links,
    transcript: { state: 'not_applicable', reason: 'article' },
    warnings: body ? [] : ['Only the public article preview was returned'],
    extractor: { version: VERSION, source: 'fxtwitter_public_article' },
  };
}

function expandedLinks(post) {
  const links = [
    ...(post.entities?.urls || []).map((entry) => ({
      originalUrl: entry.url,
      canonicalUrl: entry.unwound_url || entry.expanded_url || entry.url,
      title: entry.title,
      description: entry.description,
    })),
    ...(post.raw_text?.facets || [])
      .filter((entry) => entry.type === 'url')
      .map((entry) => ({
        originalUrl: entry.original,
        canonicalUrl: entry.replacement || entry.original,
      })),
    ...(post.text?.match(/https?:\/\/[^\s<>]+/g) || []).map((canonicalUrl) => ({
      canonicalUrl,
    })),
  ];
  const card = post.card || post.twitter_card;
  if (card && typeof card === 'object' && card.url)
    links.push({
      canonicalUrl: card.url,
      title: card.title,
      description: card.description,
      image: card.image,
    });
  const seen = new Set();
  return links
    .filter((entry) => {
      const url = safeUrl(entry.canonicalUrl);
      if (!url || seen.has(url) || /\/(?:photo|video)\/\d+/.test(url))
        return false;
      seen.add(url);
      entry.canonicalUrl = url;
      return true;
    })
    .slice(0, 10);
}

function normalizePost(post, fallbackIdentity, depth = 0) {
  const username = post.author?.screen_name || post.user?.screen_name;
  const id = String(post.id || post.id_str || fallbackIdentity.objectId);
  const identity = {
    platform: 'twitter',
    objectType: 'post',
    objectId: id,
    canonicalUrl: username
      ? `https://x.com/${username}/status/${id}`
      : fallbackIdentity.canonicalUrl,
  };
  const author = text(post.author?.name || post.user?.name || username);
  const body = text(post.text || post.full_text);
  const media = mediaEntries(post);
  const relations = expandedLinks(post).map((entry) => ({
    ...entry,
    type:
      identifyTwitterUrl(entry.canonicalUrl)?.objectType === 'article'
        ? 'article'
        : 'linked_url',
  }));
  const relatedItems = [];
  if (post.article && depth < 2) {
    const article = articleChild(post.article, author);
    relatedItems.push(article);
    if (
      !relations.some(
        (entry) => entry.canonicalUrl === article.identity.canonicalUrl,
      )
    )
      relations.push({
        type: 'article',
        canonicalUrl: article.identity.canonicalUrl,
        platform: 'twitter',
      });
  }
  const quote = post.quote || post.quoted_tweet;
  if (quote && (quote.text || quote.article) && depth < 2) {
    const child = normalizePost(quote, identity, depth + 1);
    relatedItems.push({
      ...child,
      state: 'complete',
      relation: {
        type: 'quoted_post',
        canonicalUrl: child.identity.canonicalUrl,
      },
    });
    relations.push({
      type: 'quoted_post',
      platform: 'twitter',
      canonicalUrl: child.identity.canonicalUrl,
      objectId: child.identity.objectId,
    });
  }
  if (quote && !quote.text && !quote.article) {
    relatedItems.push({
      state: 'failed',
      identity: {
        platform: 'twitter',
        objectType: 'unavailable_post',
        objectId: quote.id || quote.id_str || null,
      },
      error: { message: 'Quoted post is unavailable from the public source' },
    });
  }
  const replyId = post.replying_to_status || post.in_reply_to_status_id_str;
  if (replyId)
    relations.push({
      type: 'reply_to',
      platform: 'twitter',
      objectId: String(replyId),
      canonicalUrl: `https://x.com/i/web/status/${replyId}`,
    });
  return {
    identity,
    resolvedUrl: identity.canonicalUrl,
    content: {
      title: body.slice(0, 180) || `Post by ${author}`,
      body,
      author,
      authorUrl: username ? `https://x.com/${username}` : null,
      authorId: post.author?.id || post.user?.id_str,
      publishedAt: post.created_at || null,
      language: post.lang,
      stats: {
        likes: post.likes ?? post.favorite_count,
        reposts: post.retweets,
        replies: post.replies ?? post.conversation_count,
        views: post.views,
        bookmarks: post.bookmarks,
        quotes: post.quotes,
      },
      poll: sanitize(post.poll),
      communityNote: sanitize(post.community_note),
      raw: sanitize({ ...post, quote: undefined, quoted_tweet: undefined }),
    },
    media,
    relations,
    relatedItems,
    transcript: media.some((entry) => entry.kind === 'video')
      ? {
          state: 'unavailable',
          reason:
            'Public post sources did not return subtitles; captured-media local transcription is not configured',
        }
      : { state: 'not_applicable', reason: 'No root speech video' },
    extractor: { version: VERSION },
  };
}

async function enrichLinks(result, options) {
  for (const child of result.relatedItems || [])
    if (child.identity.objectType === 'post') await enrichLinks(child, options);
  for (const relation of result.relations || []) {
    if (
      !['linked_url', 'article'].includes(relation.type) ||
      result.relatedItems.some(
        (child) => child.identity?.canonicalUrl === relation.canonicalUrl,
      )
    )
      continue;
    const identity = identifyTwitterUrl(relation.canonicalUrl);
    if (identity?.objectType === 'post') continue;
    // Arbitrary article requests need a DNS-pinned transport. React Native fetch
    // cannot guarantee that, so retain a child with honest partial context unless
    // the caller supplies the same safe article extractor used elsewhere.
    try {
      if (!identity && options.enrichLinkedUrl) {
        const child = await options.enrichLinkedUrl(relation.canonicalUrl);
        result.relatedItems.push({ ...child, state: 'complete', relation });
      } else {
        result.relatedItems.push({
          state: 'partial',
          relation,
          identity: identity || {
            platform: 'web',
            objectType: 'page',
            canonicalUrl: relation.canonicalUrl,
          },
          content: {
            title: relation.title || relation.canonicalUrl,
            body: relation.description || '',
            raw: sanitize(relation),
          },
          warnings: [
            'Full article body unavailable without a safe linked-page extractor',
          ],
          transcript: { state: 'not_applicable', reason: 'linked page' },
        });
      }
    } catch (error) {
      result.relatedItems.push({
        state: 'failed',
        relation,
        content: { title: relation.title, body: relation.description },
        error: { message: error.message },
      });
    }
  }
}

export async function enrichTwitterUrl(value, options = {}) {
  let identity = identifyTwitterUrl(value);
  if (!identity) throw new Error('Unsupported X/Twitter URL');
  if (identity.objectType === 'redirect') {
    const resolved = options.resolvePublicUrl
      ? await options.resolvePublicUrl(identity.canonicalUrl)
      : await resolveTwitterShortUrl(identity.canonicalUrl, options);
    identity = safeUrl(resolved, REDIRECT_HOSTS)
      ? identifyTwitterUrl(resolved)
      : null;
    if (!identity || identity.objectType === 'redirect')
      throw new Error('Short link did not resolve to an X post or profile');
  }
  const warnings = [];
  const sources = [];
  const failedSources = {};
  const get = async (url, source) => {
    try {
      const data = await requestJson(url, options);
      sources.push(source);
      return data;
    } catch (error) {
      if (error.sourceData) failedSources[source] = error.sourceData;
      warnings.push(error.message);
      return null;
    }
  };
  if (identity.objectType === 'profile') {
    if (options.allowThirdParty === false)
      throw new Error(
        'Public profile enrichment requires the FxTwitter fallback',
      );
    const data = await get(
      `https://api.fxtwitter.com/${encodeURIComponent(identity.objectId)}`,
      'fxtwitter_public_profile',
    );
    if (!data?.user) throw new Error('Public X profile is unavailable');
    const user = data.user;
    return {
      identity,
      rawSources: { fxtwitterPublicProfile: data },
      resolvedUrl: identity.canonicalUrl,
      content: {
        title: text(user.name),
        body: text(user.description),
        author: user.screen_name,
        stats: {
          followers: user.followers,
          following: user.following,
          posts: user.tweets,
        },
        raw: sanitize(user),
      },
      media: [],
      relations: [],
      relatedItems: [],
      transcript: { state: 'not_applicable', reason: 'profile' },
      warnings,
      extractor: {
        version: VERSION,
        sources,
        thirdParty: 'FxTwitter public API',
      },
    };
  }
  if (identity.objectType !== 'post')
    throw new Error(
      'This X page is saved; public extraction currently supports posts and profiles. Native articles are captured when attached to a public post.',
    );
  const official = await get(
    `https://cdn.syndication.twimg.com/tweet-result?id=${identity.objectId}&lang=en&token=0`,
    'x_public_syndication',
  );
  const fallback =
    options.allowThirdParty === false
      ? null
      : await get(
          `https://api.fxtwitter.com/status/${identity.objectId}`,
          'fxtwitter_public_api',
        );
  const post = fallback?.tweet || (official?.text ? official : null);
  if (
    !post ||
    String(post.id || post.id_str) !== identity.objectId ||
    (!post.text && !post.article)
  )
    throw Object.assign(
      new Error(
        'Public X post unavailable (deleted, protected, restricted or rate limited)',
      ),
      {
        rawSources: {
          publicSyndication: official,
          fxtwitterPublicApi:
            fallback || failedSources.fxtwitter_public_api || null,
        },
        extractor: { version: VERSION, sources, state: 'failed' },
      },
    );
  const result = normalizePost(post, identity);
  await enrichLinks(result, options);
  return {
    ...result,
    rawSources: { publicSyndication: official, fxtwitterPublicApi: fallback },
    warnings,
    extractor: {
      version: VERSION,
      sources,
      thirdParty: fallback?.tweet ? 'FxTwitter public API' : null,
      extractedAt: new Date().toISOString(),
      limitations: [
        'Public content only',
        'Media manifest uses remote URLs; no offline cache',
        'Linked-page body extraction requires a safe transport',
      ],
    },
  };
}
