const VERSION = 'tiktok-v1';

function publicSource(value) {
  if (Array.isArray(value)) return value.map(publicSource);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(
        ([key]) =>
          !/token|cookie|session|secret|password|authorization|csrf|secuid/i.test(
            key,
          ),
      )
      .map(([key, child]) => [key, publicSource(child)]),
  );
}

export function identifyTikTokUrl(value) {
  try {
    const url = new URL(value);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.port ||
      !/(^|\.)tiktok\.com$/.test(url.hostname)
    )
      return null;
    const parts = url.pathname.split('/').filter(Boolean);
    const post = url.pathname.match(/\/@([^/]+)\/(video|photo)\/(\d+)/);
    const embed = url.pathname.match(
      /\/(?:embed\/(?:v2\/)?|player\/v1\/)(\d+)/,
    );
    const share = url.pathname.match(/\/share\/(video|photo)\/(\d+)/);
    const objectId = post?.[3] || embed?.[1] || share?.[2] || null;
    const objectType =
      post?.[2] ||
      share?.[1] ||
      (embed
        ? 'video'
        : parts[0]?.startsWith('@')
          ? parts[1] === 'live'
            ? 'live'
            : 'profile'
          : ['vm.tiktok.com', 'vt.tiktok.com'].includes(url.hostname) ||
              parts[0] === 't'
            ? 'redirect'
            : parts[0] || 'page');
    url.protocol = 'https:';
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (
        /^(utm_|is_from_|sender_|share_|_)/.test(key) ||
        [
          'refer',
          'referer_url',
          'lang',
          'timestamp',
          'u_code',
          'checksum',
          'sec_user_id',
        ].includes(key)
      )
        url.searchParams.delete(key);
    }
    if (post) {
      url.hostname = 'www.tiktok.com';
      url.pathname = `/@${post[1]}/${post[2]}/${post[3]}`;
      url.search = '';
    }
    return {
      platform: 'tiktok',
      objectType,
      objectId,
      canonicalUrl: url.toString(),
    };
  } catch {
    return null;
  }
}

export const canHandleTikTokUrl = (value) => Boolean(identifyTikTokUrl(value));

function decode(value = '') {
  return String(value)
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

function safeUrl(value) {
  try {
    const url = new URL(decode(value));
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      /^(localhost|127\.|10\.|192\.168\.|169\.254\.|\[)/.test(url.hostname)
    )
      return null;
    return url.toString();
  } catch {
    return null;
  }
}

function mediaUrl(value) {
  return safeUrl(
    typeof value === 'string'
      ? value
      : value?.urlList?.[0] || value?.UrlList?.[0] || value?.url,
  );
}

function meta(html, name) {
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    const attrs = Object.fromEntries(
      [...tag.matchAll(/([\w:-]+)\s*=\s*["']([^"']*)["']/g)].map((m) => [
        m[1].toLowerCase(),
        decode(m[2]),
      ]),
    );
    if (attrs.property === name || attrs.name === name)
      return attrs.content || '';
  }
  return '';
}

function states(html) {
  const values = [];
  for (const match of html.matchAll(
    /<script\b[^>]*\bid=["'](?:__UNIVERSAL_DATA_FOR_REHYDRATION__|SIGI_STATE|__NEXT_DATA__|__FRONTITY_CONNECT_STATE__)["'][^>]*>([\s\S]*?)<\/script>/g,
  )) {
    try {
      values.push(JSON.parse(match[1]));
    } catch {
      /* HTML fallback remains available. */
    }
  }
  return values;
}

function findItem(values, id) {
  const queue = [...values];
  for (let count = 0; queue.length && count < 30000; count++) {
    const value = queue.shift();
    if (!value || typeof value !== 'object') continue;
    if (value.itemInfos && (!id || String(value.itemInfos.id) === id)) {
      const info = value.itemInfos;
      return {
        ...info,
        desc: info.text,
        author: { ...value.authorInfos, nickname: value.authorInfos?.nickName },
        music: value.musicInfos,
        stats: {
          likes: info.diggCount,
          shares: info.shareCount,
          views: info.playCount,
          comments: info.commentCount,
        },
        video: {
          ...info.video,
          playAddr: info.video?.urls?.[0],
          cover: info.covers?.[0],
        },
        imagePost: value.imagePostInfo
          ? { images: value.imagePostInfo.displayImages || [] }
          : null,
      };
    }
    if (
      (value.video || value.imagePost) &&
      (value.desc !== undefined || value.author) &&
      (!id || String(value.id) === id)
    )
      return value;
    queue.push(
      ...Object.values(value).filter((v) => v && typeof v === 'object'),
    );
  }
  return null;
}

async function request(url, options, kind = 'page') {
  const parsed = new URL(url);
  const allowed =
    kind === 'caption'
      ? /(^|\.)(tiktok\.com|tiktokcdn\.com|tiktokcdn-us\.com|tiktokcdn-eu\.com|byteoversea\.com|ibytedtos\.com)$/.test(
          parsed.hostname,
        )
      : canHandleTikTokUrl(url);
  if (!allowed || !safeUrl(url)) throw new Error('Unsafe TikTok source URL');
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    options.timeoutMs || 12000,
  );
  try {
    const response = await (options.fetch || globalThis.fetch)(url, {
      signal: controller.signal,
      credentials: 'omit',
      redirect: 'error',
      headers: {
        'User-Agent': 'Mozilla/5.0',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    if (!response.ok) throw new Error(`TikTok HTTP ${response.status}`);
    const text = await response.text();
    if (text.length > 5000000) throw new Error('TikTok response exceeds 5 MB');
    return { text, url: response.url || url };
  } finally {
    clearTimeout(timeout);
  }
}

// Expo 57 exposes manual redirects. Validate each destination before following.
async function resolveShortUrl(identity, options) {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    options.timeoutMs || 12000,
  );
  try {
    let current = identity.canonicalUrl;
    for (let count = 0; count < 5; count++) {
      const response = await (options.fetch || globalThis.fetch)(current, {
        credentials: 'omit',
        signal: controller.signal,
        redirect: 'manual',
      });
      if (response.url && response.url !== current)
        throw new Error('TikTok redirect was followed without validation');
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        await response.body?.cancel();
        const resolved =
          location && identifyTikTokUrl(new URL(location, current).href);
        if (!resolved)
          throw new Error('TikTok redirect destination is unsupported');
        if (resolved.objectType !== 'redirect') return resolved;
        current = resolved.canonicalUrl;
        continue;
      }
      await response.body?.cancel();
      throw new Error('TikTok share redirect could not be resolved');
    }
    throw new Error('TikTok redirect limit exceeded');
  } finally {
    clearTimeout(timer);
  }
}

export async function enrichTikTokUrl(value, options = {}) {
  let identity = identifyTikTokUrl(value);
  if (!identity) throw new Error('Unsupported TikTok URL');
  if (identity.objectType === 'redirect')
    identity = await resolveShortUrl(identity, options);
  const warnings = [];
  const sources = [];
  const get = async (url) => {
    try {
      const result = await request(url, options);
      sources.push({ url, characters: result.text.length });
      return result.text;
    } catch (error) {
      warnings.push(error.message);
      return '';
    }
  };
  let html = await get(identity.canonicalUrl);
  let item = findItem(states(html), identity.objectId);
  if (!item && identity.objectId) {
    const embed = await get(
      `https://www.tiktok.com/embed/v2/${identity.objectId}`,
    );
    item = findItem(states(embed), identity.objectId);
    html += embed;
  }
  let oembed = {};
  try {
    oembed = JSON.parse(
      (await get(
        `https://www.tiktok.com/oembed?url=${encodeURIComponent(identity.canonicalUrl)}`,
      )) || '{}',
    );
  } catch {
    warnings.push('TikTok oEmbed response was not JSON');
  }
  const caption =
    item?.desc ||
    oembed.title ||
    meta(html, 'og:description') ||
    meta(html, 'description');
  const title = caption || meta(html, 'og:title');
  if (!item && (!title || /^(TikTok - Make Your Day|TikTok)$/i.test(title)))
    throw new Error(
      'TikTok public content unavailable (private, removed, login or bot restriction)',
    );
  if (item?.imagePost) identity = { ...identity, objectType: 'photo' };
  if (item?.author?.uniqueId && identity.objectId) {
    identity = {
      ...identity,
      canonicalUrl: `https://www.tiktok.com/@${encodeURIComponent(item.author.uniqueId)}/${identity.objectType}/${identity.objectId}`,
    };
  }
  const author =
    typeof item?.author === 'string'
      ? item.author
      : item?.author?.nickname ||
        item?.author?.uniqueId ||
        oembed.author_name ||
        '';
  const media = [];
  for (const [index, image] of (item?.imagePost?.images || []).entries()) {
    const remoteUrl = mediaUrl(image.imageURL || image.displayImage || image);
    if (remoteUrl)
      media.push({
        type: 'image',
        kind: 'image',
        position: index,
        remoteUrl,
        index,
        width: image.imageWidth || image.width,
        height: image.imageHeight || image.height,
        source: 'tiktok_public_data',
      });
  }
  const videoUrl =
    mediaUrl(item?.video?.playAddr) ||
    mediaUrl(item?.video?.downloadAddr) ||
    safeUrl(decode(html.match(/<video[^>]+src=["']([^"']+)/i)?.[1] || ''));
  const thumbnail =
    mediaUrl(item?.video?.cover) ||
    mediaUrl(item?.video?.originCover) ||
    safeUrl(oembed.thumbnail_url) ||
    safeUrl(meta(html, 'og:image'));
  if (videoUrl && identity.objectType !== 'photo')
    media.push({
      type: 'video',
      kind: 'video',
      position: media.length,
      remoteUrl: videoUrl,
      thumbnailUrl: thumbnail,
      width: item?.video?.width,
      height: item?.video?.height,
      durationSeconds: item?.video?.duration,
      source: 'tiktok_public_data',
    });
  if (thumbnail && !media.length)
    media.push({
      type: 'image',
      kind: 'thumbnail',
      position: media.length,
      remoteUrl: thumbnail,
      role: 'thumbnail',
      source: 'tiktok_public_metadata',
    });
  const tracks =
    item?.video?.subtitleInfos || item?.video?.claInfo?.captionInfos || [];
  let transcript = {
    state: 'unavailable',
    reason:
      'No public subtitle track; local media transcription is not configured for captures',
    tracks,
  };
  if (identity.objectType !== 'video')
    transcript = {
      state: 'not_applicable',
      reason: 'TikTok content has no root video transcript',
    };
  else if (tracks.length) {
    const track =
      tracks.find((entry) =>
        /^en/i.test(entry.LanguageCodeName || entry.language || ''),
      ) || tracks[0];
    try {
      const result = await request(track.Url || track.url, options, 'caption');
      const text = decode(
        result.text
          .replace(/<[^>]*>/g, '')
          .split(/\r?\n/)
          .filter(
            (line) => line.trim() && !/^(WEBVTT|\d+$|\d{2}:|NOTE)/.test(line),
          )
          .join(' '),
      );
      transcript = text
        ? {
            state: 'complete',
            text,
            language: track.LanguageCodeName || track.language,
            source: 'tiktok_subtitles',
            tracks,
            raw: result.text,
          }
        : {
            state: 'unavailable',
            reason: 'Public subtitle track was empty',
            tracks,
          };
    } catch (error) {
      transcript = { state: 'failed', reason: error.message, tracks };
    }
  }
  const relations = [
    ...new Set((caption || '').match(/https?:\/\/[^\s<>]+/g) || []),
  ]
    .map(safeUrl)
    .filter(Boolean)
    .map((canonicalUrl) => ({ type: 'linked_url', canonicalUrl }));
  if (item?.music?.id)
    relations.push({
      type: 'sound',
      platform: 'tiktok',
      objectId: String(item.music.id),
      title: item.music.title,
      author: item.music.authorName,
    });
  const timestamp = Number(item?.createTime);
  return {
    identity,
    resolvedUrl: identity.canonicalUrl,
    content: {
      title,
      body: caption,
      author,
      authorUrl:
        safeUrl(oembed.author_url) ||
        (item?.author?.uniqueId
          ? `https://www.tiktok.com/@${encodeURIComponent(item.author.uniqueId)}`
          : null),
      publishedAt:
        timestamp > 0 && timestamp < 1e11
          ? new Date(timestamp * 1000).toISOString()
          : null,
      durationSeconds: item?.video?.duration,
      stats: item?.stats || {},
      raw: publicSource({ item, oembed }),
    },
    media,
    transcript,
    relations,
    warnings,
    extractor: {
      version: VERSION,
      sources,
      extractedAt: new Date().toISOString(),
      limitations: [
        'Public unauthenticated content only',
        'Media URLs may expire; remote manifest is not an offline cache',
        'Comments and live streams are not downloaded',
      ],
    },
  };
}
