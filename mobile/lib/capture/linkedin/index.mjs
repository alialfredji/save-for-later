const LIMIT = 2_000_000;
const list = (value) => (Array.isArray(value) ? value : value ? [value] : []);
const pageHost = (host) =>
  host === 'lnkd.in' ||
  host === 'linkedin.com' ||
  /^(www|[a-z]{2})\.linkedin\.com$/.test(host);

function safeUrl(value, media = false) {
  try {
    const url = new URL(value);
    const allowed = media
      ? ['media.licdn.com', 'dms.licdn.com'].includes(url.hostname)
      : pageHost(url.hostname);
    return (media
      ? url.protocol === 'https:'
      : ['http:', 'https:'].includes(url.protocol)) &&
      !url.username &&
      !url.password &&
      !url.port &&
      allowed
      ? url
      : null;
  } catch {
    return null;
  }
}

export function canHandleLinkedInUrl(value) {
  return Boolean(safeUrl(value));
}

export function identifyLinkedInUrl(value) {
  const url = safeUrl(value);
  if (!url) throw new Error('Unsupported LinkedIn URL.');
  url.protocol = 'https:';
  if (url.hostname !== 'lnkd.in') url.hostname = 'www.linkedin.com';
  url.hash = '';
  for (const key of [...url.searchParams.keys()]) {
    if (
      /^(utm_|trk|trackingId|rcm|lipi|midToken|midSig|originalSubdomain)/i.test(
        key,
      )
    )
      url.searchParams.delete(key);
  }
  let path = url.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    /* Keep malformed escapes as an opaque path. */
  }
  const urn = path.match(/(?:urn:li:|[-_])(activity|ugcPost|share)[:-](\d+)/);
  const objectType =
    url.hostname === 'lnkd.in'
      ? 'redirect'
      : /\/(posts|feed\/update|embed\/feed\/update)\//.test(path)
        ? 'post'
        : /^\/pulse\//.test(path)
          ? 'article'
          : /^\/in\//.test(path)
            ? 'profile'
            : /^\/(company|school|showcase)\//.test(path)
              ? 'organization'
              : /^\/jobs\//.test(path)
                ? 'job'
                : /^\/events\//.test(path)
                  ? 'event'
                  : /^\/video\//.test(path)
                    ? 'video'
                    : /^\/newsletters\//.test(path)
                      ? 'newsletter'
                      : 'page';
  return {
    platform: 'linkedin',
    objectType,
    objectId: urn?.[2] || path.split('/').filter(Boolean).at(-1) || null,
    urn: urn ? `urn:li:${urn[1]}:${urn[2]}` : null,
    canonicalUrl: url.href,
    submittedUrl: String(value),
  };
}

function decode(value = '') {
  return String(value).replace(
    /&(#x[\da-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi,
    (match, entity) => {
      if (entity[0] === '#') {
        const n =
          entity[1].toLowerCase() === 'x'
            ? parseInt(entity.slice(2), 16)
            : Number(entity.slice(1));
        return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : match;
      }
      return (
        { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' }[
          entity.toLowerCase()
        ] || match
      );
    },
  );
}
function text(value) {
  return decode(
    String(value || '')
      .replace(/<br\s*\/?\s*>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  ).trim();
}
function attrs(tag) {
  return Object.fromEntries(
    [...tag.matchAll(/([\w:-]+)\s*=\s*(["'])([\s\S]*?)\2/g)].map((m) => [
      m[1].toLowerCase(),
      decode(m[3]),
    ]),
  );
}
function json(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}
function asset(value) {
  return (
    safeUrl(typeof value === 'string' ? value : value?.url, true)?.href || ''
  );
}

function publicSource(value) {
  if (Array.isArray(value)) return value.map(publicSource);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .filter(
          ([key]) =>
            !/token|cookie|authorization|password|secret|session|csrf/i.test(
              key,
            ),
        )
        .map(([key, child]) => [key, publicSource(child)]),
    );
  return value;
}

export function extractLinkedInPage(html, identity) {
  const metadata = {};
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrs(match[0]);
    const key = a.property || a.name;
    if (
      /^(og:(title|description|image|type|site_name)|twitter:(title|description|image)|description|author|article:(published_time|modified_time))$/.test(
        key || '',
      )
    )
      metadata[key] = a.content;
  }
  const structured = [
    ...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi),
  ]
    .filter((m) => attrs(m[1]).type === 'application/ld+json')
    .flatMap((m) => list(json(m[2])))
    .flatMap((v) => v?.['@graph'] || v || []);
  const root =
    structured.find((v) =>
      list(v['@type']).some((t) =>
        [
          'SocialMediaPosting',
          'VideoObject',
          'Article',
          'NewsArticle',
          'BlogPosting',
          'Person',
          'Organization',
          'JobPosting',
          'Event',
        ].includes(t),
      ),
    ) || {};
  const author = list(root.author || root.creator)[0] || {};
  const title = text(
    root.headline ||
      root.name ||
      metadata['og:title'] ||
      html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1],
  );
  const body = text(
    root.articleBody ||
      root.description ||
      root.text ||
      metadata['og:description'] ||
      metadata.description,
  );
  if (
    !Object.keys(root).length &&
    (!title ||
      /sign in|log ?in|security verification|authwall|linkedin:.*sign/i.test(
        title,
      ))
  )
    throw new Error(
      'LinkedIn public content is unavailable or requires sign in.',
    );
  const canonical = [
    root['@id'],
    ...[...html.matchAll(/<link\b[^>]*>/gi)]
      .map((m) => attrs(m[0]))
      .filter((a) => a.rel === 'canonical')
      .map((a) => a.href),
  ].find(canHandleLinkedInUrl);
  const resolvedIdentity = canonical
    ? { ...identifyLinkedInUrl(canonical), submittedUrl: identity.submittedUrl }
    : identity;
  const media = [];
  const add = (type, url, extra = {}) => {
    const remoteUrl = asset(url);
    if (remoteUrl && !media.some((m) => m.remoteUrl === remoteUrl))
      media.push({ type, kind: type, remoteUrl, ...extra });
  };
  list(root.image).forEach((image) =>
    add('image', image, { altText: image.caption || image.description || '' }),
  );
  if (root['@type'] === 'VideoObject')
    add('video', root.contentUrl, {
      width: root.width,
      height: root.height,
      duration: root.duration,
    });
  for (const video of list(root.video))
    add('video', video.contentUrl, { duration: video.duration });
  list(root.thumbnailUrl || metadata['og:image']).forEach((image) =>
    add('thumbnail', image),
  );
  const documentTag = [...html.matchAll(/<iframe\b[^>]*>/gi)]
    .map((m) => attrs(m[0]))
    .find((a) => a['data-native-document-config']);
  const document =
    json(documentTag?.['data-native-document-config'])?.doc || null;
  for (const page of document?.coverPages || [])
    add('image', page.config?.src, { role: 'document_preview' });
  const actionCount = (statistics, action) => {
    const entry = list(statistics).find(
      (item) =>
        String(item?.interactionType || '')
          .split('/')
          .at(-1) === action,
    );
    if (entry?.userInteractionCount == null) return undefined;
    const value = Number(entry?.userInteractionCount);
    return entry && Number.isSafeInteger(value) && value >= 0
      ? value
      : undefined;
  };
  const statistics = {
    likes: actionCount(root.interactionStatistic, 'LikeAction'),
    comments: actionCount(root.interactionStatistic, 'CommentAction'),
  };
  const relations = list(root.comment)
    .slice(0, 50)
    .map((comment) => ({
      type: 'comment',
      platform: 'linkedin',
      content: {
        body: text(comment.text),
        author: (comment.author || comment.creator)?.name || '',
        publishedAt: comment.datePublished,
      },
      likes: actionCount(comment.interactionStatistic, 'LikeAction'),
    }));
  for (const match of body.matchAll(/https?:\/\/[^\s<>]+/g)) {
    try {
      const u = new URL(match[0]);
      if (!u.username && !u.password)
        relations.push({ type: 'linked_page', canonicalUrl: u.href });
    } catch {
      /* Ignore malformed links. */
    }
  }
  return {
    identity: resolvedIdentity,
    content: {
      title,
      body,
      author: typeof author === 'string' ? author : author.name || '',
      authorUrl: safeUrl(author.url)?.href || null,
      publishedAt: root.datePublished || root.uploadDate || null,
      modifiedAt: root.dateModified || null,
      stats: statistics,
      followers: actionCount(author.interactionStatistic, 'FollowAction'),
      keywords: root.keywords || null,
      raw: publicSource({ metadata, structured, document }),
    },
    media,
    relations,
    comments: {
      items: relations.filter((entry) => entry.type === 'comment'),
      reportedCount: statistics.comments ?? root.commentCount,
    },
    transcript: root.transcript
      ? {
          state: 'complete',
          engine: 'linkedin_public_text',
          text: text(root.transcript),
          segments: [],
        }
      : {
          state: 'not_applicable',
          reason:
            root['@type'] === 'VideoObject'
              ? 'public_captions_unavailable'
              : 'no_root_audio',
        },
    warnings: ['Public comments are a limited sample; media URLs may expire.'],
    document,
  };
}

async function fetchText(value, fetchImpl, media = false) {
  let url = safeUrl(value, media);
  if (!url) throw new Error('Unsafe LinkedIn resource URL.');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    for (let hop = 0; hop < 6; hop += 1) {
      const response = await fetchImpl(url.href, {
        signal: controller.signal,
        redirect: 'manual',
        credentials: 'omit',
        headers: { Accept: media ? 'application/json' : 'text/html' },
      });
      if (response.status >= 300 && response.status < 400) {
        url = safeUrl(
          new URL(response.headers.get('location'), url).href,
          media,
        );
        if (!url)
          throw new Error('LinkedIn redirected to an unsupported host.');
        continue;
      }
      if (!response.ok)
        throw new Error(
          `LinkedIn request failed with HTTP ${response.status}.`,
        );
      if (response.url && !safeUrl(response.url, media))
        throw new Error('Unexpected LinkedIn response host.');
      if (Number(response.headers.get('content-length')) > LIMIT)
        throw new Error('LinkedIn response exceeds the capture limit.');
      const body = await response.text();
      if (body.length > LIMIT)
        throw new Error('LinkedIn response exceeds the capture limit.');
      return { body, url: response.url || url.href };
    }
    throw new Error('LinkedIn redirect limit exceeded.');
  } finally {
    clearTimeout(timeout);
  }
}

export async function enrichLinkedInUrl(value, options = {}) {
  const initial = identifyLinkedInUrl(value);
  const fetchImpl = options.fetch || globalThis.fetch;
  const page = await fetchText(initial.canonicalUrl, fetchImpl);
  const identity = {
    ...identifyLinkedInUrl(page.url),
    submittedUrl: initial.submittedUrl,
  };
  const result = extractLinkedInPage(page.body, identity);
  if (result.document?.manifestUrl) {
    try {
      const manifest = JSON.parse(
        (await fetchText(result.document.manifestUrl, fetchImpl, true)).body,
      );
      result.content.raw.documentManifest = publicSource(manifest);
      const resolution = list(manifest.perResolutions)
        .filter((r) => asset(r.imageManifestUrl))
        .sort((a, b) => Math.abs(a.width - 810) - Math.abs(b.width - 810))[0];
      if (resolution) {
        const images = JSON.parse(
          (await fetchText(resolution.imageManifestUrl, fetchImpl, true)).body,
        );
        result.content.raw.imageManifest = publicSource(images);
        const slides = list(images.pages)
          .slice(0, 100)
          .map((url, index) => ({
            type: 'image',
            kind: 'image',
            role: 'document_slide',
            position: index + 1,
            remoteUrl: asset(url),
            width: resolution.width,
            height: resolution.height,
          }))
          .filter((m) => m.remoteUrl);
        if (slides.length)
          result.media = [
            ...result.media.filter((m) => m.role !== 'document_preview'),
            ...slides,
          ];
      }
      if (manifest.transcriptManifestUrl) {
        try {
          const transcript = JSON.parse(
            (await fetchText(manifest.transcriptManifestUrl, fetchImpl, true))
              .body,
          );
          result.content.raw.documentTranscript = publicSource(transcript);
          list(transcript.pages)
            .slice(0, 100)
            .forEach((body, index) => {
              if (typeof body === 'string' && body.trim())
                result.relations.push({
                  type: 'document_page',
                  position: index + 1,
                  content: { body: text(body) },
                });
            });
          if (
            !list(transcript.pages).some(
              (body) => typeof body === 'string' && body.trim(),
            )
          )
            result.warnings.push(
              'Document transcript contains no public text.',
            );
        } catch (error) {
          result.warnings.push(`Document text unavailable: ${error.message}`);
        }
      }
    } catch (error) {
      result.warnings.push(`Document enrichment incomplete: ${error.message}`);
    }
  }
  delete result.document;
  return {
    ...result,
    resolvedUrl: identity.canonicalUrl,
    capturedAt: new Date().toISOString(),
    extractor: { name: 'linkedin', version: 1, source: 'public_page' },
  };
}
