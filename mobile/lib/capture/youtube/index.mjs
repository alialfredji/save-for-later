const MAX_HTML_LENGTH = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;
const PAGE_HEADERS = {
  Accept: 'text/html,application/xhtml+xml',
  'Accept-Language': 'en-US,en;q=0.9',
  'User-Agent':
    'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148',
};
const INNERTUBE_URL =
  'https://www.youtube.com/youtubei/v1/player?prettyPrint=false';
const INNERTUBE_CLIENTS = [
  { clientName: 'IOS', clientVersion: '20.10.3' },
  {
    clientName: 'ANDROID',
    clientVersion: '20.10.38',
    userAgent: 'com.google.android.youtube/20.10.38 (Linux; U; Android 14)',
  },
];

function cleanUrl(value) {
  return typeof value === 'string'
    ? value.trim().replace(/[),.;\]}]+$/g, '')
    : '';
}

function normalizedHost(url) {
  return url.hostname.toLowerCase().replace(/^www\./, '');
}

function isYouTubeHost(url) {
  const host = normalizedHost(url);
  return (
    host === 'youtube.com' ||
    host.endsWith('.youtube.com') ||
    host === 'youtu.be' ||
    host === 'youtube-nocookie.com' ||
    host.endsWith('.youtube-nocookie.com')
  );
}

function requireYouTubeUrl(value) {
  const url = new URL(cleanUrl(value));
  if (url.protocol === 'http:') {
    url.protocol = 'https:';
  }
  if (url.protocol !== 'https:' || !isYouTubeHost(url)) {
    throw new Error('This is not a supported YouTube URL.');
  }
  url.username = '';
  url.password = '';
  return url;
}

export function canHandleYouTubeUrl(value) {
  try {
    requireYouTubeUrl(value);
    return true;
  } catch {
    return false;
  }
}

export function identifyYouTubeUrl(value) {
  const submitted = requireYouTubeUrl(value);
  const pathParts = submitted.pathname.split('/').filter(Boolean);
  let objectType = 'video';
  let objectId = '';

  if (normalizedHost(submitted) === 'youtu.be') {
    objectId = pathParts[0] || '';
  } else if (pathParts[0] === 'shorts') {
    objectType = 'short';
    objectId = pathParts[1] || '';
  } else if (pathParts[0] === 'post') {
    objectType = 'post';
    objectId = pathParts[1] || '';
  } else if (pathParts[0] === 'embed') {
    objectId = pathParts[1] || '';
  } else {
    objectId = submitted.searchParams.get('v') || '';
  }

  if (!objectId) {
    throw new Error('The YouTube URL does not contain a video or post ID.');
  }

  const canonicalUrl =
    objectType === 'post'
      ? `https://www.youtube.com/post/${encodeURIComponent(objectId)}`
      : `https://www.youtube.com/watch?v=${encodeURIComponent(objectId)}`;

  return {
    platform: 'youtube',
    objectType,
    objectId,
    canonicalUrl,
  };
}

function decodeHtml(value) {
  return String(value || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) =>
      String.fromCodePoint(Number.parseInt(code, 16)),
    );
}

function textValue(value) {
  if (typeof value === 'string') {
    return value.trim();
  }
  if (!value || typeof value !== 'object') {
    return '';
  }
  if (typeof value.simpleText === 'string') {
    return value.simpleText.trim();
  }
  if (Array.isArray(value.runs)) {
    return value.runs
      .map((run) => run?.text || '')
      .join('')
      .trim();
  }
  return '';
}

function findJsonAfterMarker(source, marker, fromIndex = 0) {
  const markerIndex = source.indexOf(marker, fromIndex);
  if (markerIndex === -1) {
    return null;
  }
  const start = source.indexOf('{', markerIndex + marker.length);
  if (start === -1) {
    return null;
  }

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < source.length; index += 1) {
    const character = source[index];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (character === '\\') {
        escaped = true;
      } else if (character === '"') {
        inString = false;
      }
      continue;
    }
    if (character === '"') {
      inString = true;
    } else if (character === '{') {
      depth += 1;
    } else if (character === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(source.slice(start, index + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function findInlineJson(html, markers) {
  for (const marker of markers) {
    let fromIndex = 0;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const markerIndex = html.indexOf(marker, fromIndex);
      if (markerIndex === -1) {
        break;
      }
      const value = findJsonAfterMarker(html, marker, markerIndex);
      if (value) {
        return value;
      }
      fromIndex = markerIndex + marker.length;
    }
  }
  return null;
}

function findEncodedJsonAssignment(html, name) {
  const marker = `var ${name} = '`;
  const start = html.indexOf(marker);
  if (start === -1) {
    return null;
  }
  const valueStart = start + marker.length;
  const valueEnd = html.indexOf("';", valueStart);
  if (valueEnd === -1) {
    return null;
  }
  try {
    const encoded = html
      .slice(valueStart, valueEnd)
      .replace(/\\x([0-9a-f]{2})/gi, '\\u00$1')
      .replace(/\\'/g, "'")
      .replace(/"/g, '\\"');
    const decoded = JSON.parse(`"${encoded}"`);
    return JSON.parse(decoded);
  } catch {
    return null;
  }
}

function walk(value, visit, seen = new Set()) {
  if (!value || typeof value !== 'object' || seen.has(value)) {
    return null;
  }
  seen.add(value);
  const result = visit(value);
  if (result) {
    return result;
  }
  for (const child of Array.isArray(value) ? value : Object.values(value)) {
    const found = walk(child, visit, seen);
    if (found) {
      return found;
    }
  }
  return null;
}

function uniqueBy(items, key) {
  const seen = new Set();
  return items.filter((item) => {
    const value = key(item);
    if (!value || seen.has(value)) {
      return false;
    }
    seen.add(value);
    return true;
  });
}

function validImageUrl(value) {
  try {
    const url = new URL(value);
    const host = normalizedHost(url);
    const allowed =
      host === 'ytimg.com' ||
      host.endsWith('.ytimg.com') ||
      host === 'ggpht.com' ||
      host.endsWith('.ggpht.com') ||
      host === 'googleusercontent.com' ||
      host.endsWith('.googleusercontent.com');
    const youtubeImage = host === 'img.youtube.com';
    return url.protocol === 'https:' && (allowed || youtubeImage)
      ? url.href
      : '';
  } catch {
    return '';
  }
}

function largestThumbnail(thumbnails) {
  if (!Array.isArray(thumbnails)) {
    return null;
  }
  const candidates = thumbnails
    .map((thumbnail) => ({
      remoteUrl: validImageUrl(thumbnail?.url),
      width: Number(thumbnail?.width) || undefined,
      height: Number(thumbnail?.height) || undefined,
    }))
    .filter((thumbnail) => thumbnail.remoteUrl)
    .sort(
      (left, right) =>
        (right.width || 0) * (right.height || right.width || 0) -
        (left.width || 0) * (left.height || left.width || 0),
    );
  return candidates[0] || null;
}

function countValue(value) {
  const text = textValue(value) || String(value || '');
  const match = text.replace(/,/g, '').match(/([\d.]+)\s*([KMB])?/i);
  if (!match) {
    return undefined;
  }
  const multiplier = { K: 1e3, M: 1e6, B: 1e9 }[match[2]?.toUpperCase()] || 1;
  return Math.round(Number(match[1]) * multiplier);
}

function youtubeEndpointUrl(endpoint, pageUrl) {
  const rawUrl =
    endpoint?.urlEndpoint?.url ||
    endpoint?.commandMetadata?.webCommandMetadata?.url ||
    endpoint?.browseEndpoint?.canonicalBaseUrl;
  if (!rawUrl) {
    return '';
  }
  try {
    const resolved = new URL(rawUrl, pageUrl);
    if (isYouTubeHost(resolved) && resolved.pathname === '/redirect') {
      const target = resolved.searchParams.get('q');
      if (target) {
        const external = new URL(target);
        return ['http:', 'https:'].includes(external.protocol)
          ? external.href
          : '';
      }
    }
    return ['http:', 'https:'].includes(resolved.protocol) ? resolved.href : '';
  } catch {
    return '';
  }
}

function richText(value, pageUrl) {
  if (!Array.isArray(value?.runs)) {
    return textValue(value);
  }
  return value.runs
    .map((run) => {
      const text = String(run?.text || '');
      const url = youtubeEndpointUrl(run?.navigationEndpoint, pageUrl);
      return url ? `${text} (${url})` : text;
    })
    .join('')
    .trim();
}

function collectVideoRelations(renderer) {
  const relations = [];
  walk(renderer, (value) => {
    const videoId = value?.videoId || value?.watchEndpoint?.videoId;
    if (typeof videoId === 'string' && videoId) {
      relations.push({
        type: 'linked_video',
        platform: 'youtube',
        objectType: 'video',
        objectId: videoId,
        canonicalUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
      });
    }
    return null;
  });
  return uniqueBy(relations, (relation) => relation.objectId);
}

function postImages(renderer) {
  const attachment = renderer?.backstageAttachment;
  const multiImages = attachment?.postMultiImageRenderer?.images;
  const imageRenderers = Array.isArray(multiImages)
    ? multiImages.map((entry) => entry?.backstageImageRenderer)
    : [attachment?.backstageImageRenderer];

  return uniqueBy(
    imageRenderers
      .map((entry, index) => {
        const image = largestThumbnail(entry?.image?.thumbnails);
        return image
          ? {
              kind: 'image',
              position: index,
              ...image,
              altText: textValue(entry?.accessibility) || undefined,
            }
          : null;
      })
      .filter(Boolean),
    (image) => image.remoteUrl,
  );
}

function extractCommunityPost(initialData, identity) {
  const renderer = walk(initialData, (value) => {
    if (value?.postId === identity.objectId) {
      return value;
    }
    if (value?.backstagePostRenderer?.postId === identity.objectId) {
      return value.backstagePostRenderer;
    }
    return null;
  });
  if (!renderer) {
    throw new Error(
      'YouTube Community post data was not found in the public page.',
    );
  }

  const authorRun = renderer.authorText?.runs?.[0];
  const body = richText(renderer.contentText, identity.canonicalUrl);
  const compact = textValue(renderer.contentText).replace(/\s+/g, ' ').trim();
  const title = compact
    ? compact.length > 120
      ? `${compact.slice(0, 117).trimEnd()}…`
      : compact
    : `YouTube post by ${textValue(renderer.authorText) || 'unknown channel'}`;
  const media = postImages(renderer);
  const stats = {
    views: countValue(renderer.viewCountText || renderer.viewCount),
    likes: countValue(renderer.voteCount),
    comments: countValue(renderer.replyCount),
  };

  return {
    content: {
      title,
      author: textValue(renderer.authorText),
      authorUrl: youtubeEndpointUrl(
        authorRun?.navigationEndpoint,
        identity.canonicalUrl,
      ),
      body,
      publishedAt: textValue(renderer.publishedTimeText),
      stats: Object.fromEntries(
        Object.entries(stats).filter(([, value]) => value !== undefined),
      ),
    },
    media,
    relations: collectVideoRelations(renderer),
    transcript: {
      state: 'not_applicable',
      reason: 'community_post_has_no_root_transcript',
    },
  };
}

function secondsFromTimestamp(value) {
  const parts = value.split(':').map(Number);
  if (parts.some(Number.isNaN)) {
    return null;
  }
  return parts.reduce((total, part) => total * 60 + part, 0);
}

function chaptersFromDescription(description) {
  return String(description || '')
    .split('\n')
    .map((line) => {
      const match = line.trim().match(/^(\d{1,2}:)?\d{1,2}:\d{2}\s+(.+)$/);
      if (!match) {
        return null;
      }
      const timestamp = match[0].split(/\s+/, 1)[0];
      return {
        startSeconds: secondsFromTimestamp(timestamp),
        title: match[2].trim(),
      };
    })
    .filter((chapter) => chapter?.startSeconds !== null);
}

function captionTracks(player) {
  return (
    player?.captions?.playerCaptionsTracklistRenderer?.captionTracks || []
  ).filter((track) => typeof track?.baseUrl === 'string');
}

function chooseCaptionTrack(tracks, preferredLanguages = ['en']) {
  for (const language of preferredLanguages) {
    const exact = tracks.find(
      (track) => track.languageCode?.toLowerCase() === language.toLowerCase(),
    );
    if (exact) {
      return exact;
    }
    const prefix = tracks.find((track) =>
      track.languageCode
        ?.toLowerCase()
        .startsWith(`${language.toLowerCase()}-`),
    );
    if (prefix) {
      return prefix;
    }
  }
  return tracks.find((track) => track.kind !== 'asr') || tracks[0] || null;
}

function parseTimedText(xml) {
  const segments = [];
  const pattern = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
  for (const match of xml.matchAll(pattern)) {
    const start = Number(match[1].match(/\bstart="([^"]+)"/)?.[1] || 0);
    const duration = Number(match[1].match(/\bdur="([^"]+)"/)?.[1] || 0);
    const text = decodeHtml(match[2])
      .replace(/<[^>]+>/g, '')
      .trim();
    if (text) {
      segments.push({ startSeconds: start, durationSeconds: duration, text });
    }
  }
  return segments;
}

function videoFromPlayer(player, identity) {
  const details = player?.videoDetails || {};
  const microformat = player?.microformat?.playerMicroformatRenderer || {};
  const thumbnail = largestThumbnail(details.thumbnail?.thumbnails);
  const count = (value) =>
    /^(0|[1-9]\d*)$/.test(String(value ?? '')) &&
    Number.isSafeInteger(Number(value))
      ? Number(value)
      : undefined;
  return {
    content: {
      title: textValue(details.title),
      author: textValue(details.author),
      authorId: textValue(details.channelId),
      body: textValue(details.shortDescription),
      publishedAt: textValue(microformat.publishDate || microformat.uploadDate),
      durationSeconds: Number(details.lengthSeconds) || undefined,
      stats: {
        views: count(microformat.viewCount ?? details.viewCount),
        likes: count(microformat.likeCount),
      },
    },
    media: [
      {
        id: 'youtube-video',
        kind: 'video',
        position: 0,
        ...(thumbnail
          ? {
              thumbnailUrl: thumbnail.remoteUrl,
              width: thumbnail.width,
              height: thumbnail.height,
            }
          : {}),
      },
    ],
    relations: [],
    transcript: {
      state: 'pending',
      language: null,
      engine: 'youtube_captions',
      segments: [],
      text: '',
    },
    chapters: chaptersFromDescription(details.shortDescription),
    identity,
  };
}

function mergeOEmbed(result, metadata) {
  return {
    ...result,
    content: {
      ...result.content,
      title: result.content.title || textValue(metadata?.title),
      author: result.content.author || textValue(metadata?.author_name),
      authorUrl: result.content.authorUrl || textValue(metadata?.author_url),
    },
    media:
      result.media.length > 0
        ? result.media
        : [
            {
              kind: 'thumbnail',
              position: 0,
              remoteUrl: validImageUrl(metadata?.thumbnail_url),
              width: Number(metadata?.thumbnail_width) || undefined,
              height: Number(metadata?.thumbnail_height) || undefined,
            },
          ].filter((media) => media.remoteUrl),
  };
}

async function fetchWithLimit(url, options = {}, fetchImpl = globalThis.fetch) {
  const requested = requireYouTubeUrl(url);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetchImpl(requested.href, {
      ...options,
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`YouTube request failed with HTTP ${response.status}.`);
    }
    if (response.url && !isYouTubeHost(new URL(response.url))) {
      throw new Error('YouTube redirected to an unexpected host.');
    }
    const declaredLength = Number(response.headers.get('content-length')) || 0;
    if (declaredLength > MAX_HTML_LENGTH) {
      throw new Error('YouTube response was larger than the capture limit.');
    }
    const text = await response.text();
    if (text.length > MAX_HTML_LENGTH) {
      throw new Error('YouTube response was larger than the capture limit.');
    }
    return { response, text };
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw new Error('YouTube request timed out.');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchOEmbed(identity, fetchImpl) {
  if (identity.objectType === 'post') {
    return null;
  }
  const endpoint = new URL('https://www.youtube.com/oembed');
  endpoint.searchParams.set('url', identity.canonicalUrl);
  endpoint.searchParams.set('format', 'json');
  try {
    const { text } = await fetchWithLimit(
      endpoint.href,
      { headers: { Accept: 'application/json' } },
      fetchImpl,
    );
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function fetchCaption(track, fetchImpl) {
  const captionUrl = requireYouTubeUrl(
    new URL(track.baseUrl, 'https://www.youtube.com').href,
  );
  const { text } = await fetchWithLimit(
    captionUrl.href,
    { headers: { Accept: 'text/xml,application/xml' } },
    fetchImpl,
  );
  const segments = parseTimedText(text);
  if (segments.length === 0) {
    return {
      state: 'failed',
      reason: 'empty_caption_track',
      language: track.languageCode || null,
      engine: 'youtube_captions',
      segments: [],
      text: '',
    };
  }
  return {
    state: 'complete',
    language: track.languageCode || null,
    label: textValue(track.name),
    generated: track.kind === 'asr',
    engine: 'youtube_captions',
    segments,
    text: segments.map((segment) => segment.text).join(' '),
  };
}

async function fetchFreshPlayer(identity, fetchImpl, preferredLanguages) {
  let fallback = null;
  for (const client of INNERTUBE_CLIENTS) {
    try {
      const language = preferredLanguages?.[0];
      const { text } = await fetchWithLimit(
        INNERTUBE_URL,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(language ? { 'Accept-Language': language } : {}),
            ...(client.userAgent ? { 'User-Agent': client.userAgent } : {}),
          },
          body: JSON.stringify({
            context: {
              client: {
                clientName: client.clientName,
                clientVersion: client.clientVersion,
              },
            },
            videoId: identity.objectId,
          }),
        },
        fetchImpl,
      );
      const player = JSON.parse(text);
      fallback ||= player;
      if (captionTracks(player).length > 0) {
        return player;
      }
    } catch {
      // Try the next small public client context, then fall back to page data.
    }
  }
  return fallback;
}

function requestUrlFor(identity) {
  const url = new URL(
    identity.objectType === 'post'
      ? `https://www.youtube.com/post/${encodeURIComponent(identity.objectId)}`
      : identity.objectType === 'short'
        ? `https://www.youtube.com/shorts/${encodeURIComponent(identity.objectId)}`
        : identity.canonicalUrl,
  );
  url.searchParams.set('ucbcb', '1');
  return url.href;
}

export async function enrichYouTubeUrl(value, options = {}) {
  const identity = identifyYouTubeUrl(value);
  const fetchImpl = options.fetch || globalThis.fetch;
  const { text: html, response } = await fetchWithLimit(
    requestUrlFor(identity),
    {
      headers: { ...PAGE_HEADERS, Cookie: 'SOCS=CAI' },
      redirect: 'follow',
    },
    fetchImpl,
  );
  const capturedAt = new Date().toISOString();

  if (identity.objectType === 'post') {
    const initialData =
      findEncodedJsonAssignment(html, 'ytInitialData') ||
      findInlineJson(html, [
        'var ytInitialData =',
        'window["ytInitialData"] =',
        'ytInitialData =',
      ]);
    if (!initialData) {
      throw new Error('YouTube Community page data could not be read.');
    }
    return {
      ...extractCommunityPost(initialData, identity),
      rawSources: { publicPage: initialData },
      identity,
      resolvedUrl: response.url || identity.canonicalUrl,
      capturedAt,
      extractor: { name: 'youtube', version: 1, source: 'public_page' },
    };
  }

  const player =
    findEncodedJsonAssignment(html, 'ytInitialPlayerResponse') ||
    findInlineJson(html, [
      'var ytInitialPlayerResponse =',
      'ytInitialPlayerResponse =',
      '"ytInitialPlayerResponse":',
    ]);
  const preferredLanguages = options.preferredLanguages || ['en'];
  const freshPlayer = await fetchFreshPlayer(
    identity,
    fetchImpl,
    preferredLanguages,
  );
  let result = videoFromPlayer(
    player?.videoDetails ? player : freshPlayer || {},
    identity,
  );
  const oembed = await fetchOEmbed(identity, fetchImpl);
  result = mergeOEmbed(result, oembed);
  const track = chooseCaptionTrack(
    captionTracks(freshPlayer).length > 0
      ? captionTracks(freshPlayer)
      : captionTracks(player),
    preferredLanguages,
  );
  if (track) {
    try {
      result.transcript = await fetchCaption(track, fetchImpl);
    } catch (error) {
      result.transcript = {
        state: 'failed',
        reason: 'caption_download_failed',
        error: error.message,
        language: track.languageCode || null,
        engine: 'youtube_captions',
        segments: [],
        text: '',
      };
    }
  } else {
    result.transcript = {
      state: 'not_applicable',
      reason: 'captions_unavailable',
      language: null,
      engine: 'youtube_captions',
      segments: [],
      text: '',
    };
  }

  if (!result.content.title) {
    throw new Error('YouTube video metadata could not be read.');
  }

  return {
    ...result,
    rawSources: { publicPagePlayer: player, freshPlayer, oembed },
    resolvedUrl: response.url || identity.canonicalUrl,
    capturedAt,
    extractor: { name: 'youtube', version: 1, source: 'public_page' },
  };
}

export const youtubeInternals = {
  captionTracks,
  chooseCaptionTrack,
  extractCommunityPost,
  findEncodedJsonAssignment,
  findInlineJson,
  parseTimedText,
};
