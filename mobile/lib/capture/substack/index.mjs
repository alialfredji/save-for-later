import {
  canHandleSubstackUrl,
  identifySubstackUrl,
  substackUrl,
} from './urls.mjs';
import { htmlContent, imageUrl, pageMetadata, safeUrl } from './html.mjs';

export { canHandleSubstackUrl, identifySubstackUrl };

const issue = (code, message, retryable = false, stage = 'extraction') => ({
  code,
  message,
  retryable,
  stage,
});
const count = (value) =>
  Number.isInteger(Number(value)) &&
  Number(value) >= 0 &&
  value !== null &&
  value !== ''
    ? Number(value)
    : undefined;
const date = (value) => {
  const parsed = new Date(value);
  return value && !Number.isNaN(parsed.getTime())
    ? parsed.toISOString()
    : undefined;
};
const safeText = (value, max = 100_000) =>
  typeof value === 'string' ? value.slice(0, max) : undefined;
const cleanCanonical = (value) => {
  const supported = substackUrl(value);
  if (supported) return supported.href;
  const url = safeUrl(value);
  return url?.startsWith('https:') && !new URL(url).port ? url : null;
};

async function boundedGet(
  url,
  fetchImpl,
  accept = 'application/json',
  maxBytes = 2_000_000,
) {
  if (!substackUrl(url))
    throw new Error('Substack request host is not allowed.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    let current = url;
    for (let redirects = 0; redirects <= 2; redirects += 1) {
      const response = await fetchImpl(current, {
        credentials: 'omit',
        redirect: 'manual',
        signal: controller.signal,
        headers: { Accept: accept },
      });
      if (response.status >= 300 && response.status < 400) {
        const next = safeUrl(response.headers.get('location'), current);
        if (!next || !substackUrl(next) || redirects === 2)
          throw new Error('Substack redirect was rejected.');
        current = next;
        continue;
      }
      if (!response.ok)
        throw new Error(`Substack returned HTTP ${response.status}.`);
      if (response.url && !substackUrl(response.url))
        throw new Error('Substack response host is not allowed.');
      if (Number(response.headers.get('content-length') || 0) > maxBytes)
        throw new Error('Substack response exceeds the capture limit.');
      let body;
      if (response.body?.getReader && typeof TextDecoder !== 'undefined') {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let bytes = 0;
        body = '';
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > maxBytes)
              throw new Error('Substack response exceeds the capture limit.');
            body += decoder.decode(value, { stream: true });
          }
          body += decoder.decode();
        } catch (error) {
          await reader.cancel().catch(() => {});
          throw error;
        } finally {
          reader.releaseLock();
        }
      } else body = await response.text();
      if (body.length > maxBytes)
        throw new Error('Substack response exceeds the capture limit.');
      return { body, url: response.url || current };
    }
  } finally {
    clearTimeout(timer);
  }
  throw new Error('Substack redirect limit exceeded.');
}

function metrics(root) {
  const reactions =
    count(root.reaction_count) ??
    (root.reactions && !Array.isArray(root.reactions)
      ? Object.values(root.reactions).reduce(
          (total, value) => total + (count(value) || 0),
          0,
        )
      : undefined);
  return Object.fromEntries(
    Object.entries({
      likes: reactions,
      comments: count(
        root.children_count ?? root.comment_count ?? root.child_comment_count,
      ),
      reposts: count(root.restacks),
    }).filter(([, value]) => value !== undefined),
  );
}

function attachmentMedia(comment, identity) {
  const media = [];
  const links = [];
  const warnings = [];
  for (const attachment of (Array.isArray(comment.attachments)
    ? comment.attachments
    : []
  ).slice(0, 50)) {
    const value = attachment.image || attachment.video || attachment;
    const upload = value.mediaUpload || {};
    const image = imageUrl(
      value.url ||
        value.imageUrl ||
        value.image_url ||
        value.src ||
        value.source_url ||
        value.image?.url,
    );
    const video =
      attachment.type === 'video' ||
      Boolean(attachment.video || value.video_url || value.videoUrl);
    const thumbnail = imageUrl(
      value.thumbnail_url ||
        value.thumbnailUrl ||
        value.poster ||
        value.thumbnail,
    );
    if (attachment.type === 'image' && !image)
      warnings.push(
        issue(
          'SUBSTACK_MEDIA_METADATA_INCOMPLETE',
          'A Note image has no safe public source URL.',
          false,
          'media_manifest',
        ),
      );
    if (
      (video || image) &&
      (video || !media.some((entry) => entry.sourceUrl === image))
    )
      media.push({
        id: `substack-${identity.platformItemId.replace(':', '-')}-media-${media.length}`,
        type: video ? 'video' : 'image',
        position: media.length,
        ...(video ? {} : { sourceUrl: image }),
        ...(thumbnail ? { thumbnailSourceUrl: thumbnail } : {}),
        width: count(value.width ?? value.imageWidth ?? upload.width),
        height: count(value.height ?? value.imageHeight ?? upload.height),
        durationSeconds: count(
          value.duration_seconds ?? value.duration ?? upload.duration,
        ),
        altText: safeText(value.alt || value.alt_text, 10_000),
      });
    const cited = attachment.post || attachment.link || attachment;
    const linkUrl = safeUrl(cited.canonical_url || cited.url);
    if (linkUrl && !links.some((entry) => entry.canonicalUrl === linkUrl))
      links.push({
        type: attachment.post ? 'cited_post' : 'linked_page',
        canonicalUrl: linkUrl,
        title: safeText(cited.title, 10_000),
        description: safeText(
          attachment.postSelection?.text ||
            cited.description ||
            cited.selection,
          50_000,
        ),
      });
  }
  return { media, links, warnings };
}

function noteResult(data, identity) {
  const comment = data?.item?.comment || data?.comment;
  if (!comment || String(comment.id) !== identity.platformItemId.slice(5))
    return null;
  const { media, links, warnings } = attachmentMedia(comment, identity);
  const body = htmlContent(comment.body || '', identity.canonicalUrl).text;
  const author = comment.name || comment.handle;
  return {
    identity,
    content: {
      kind: 'note',
      body,
      author: safeText(author, 2000),
      authorId: String(comment.user_id || ''),
      authorHandle: safeText(comment.handle, 2000),
      authorUrl: comment.handle
        ? `https://substack.com/@${encodeURIComponent(comment.handle)}`
        : undefined,
      authorAvatar: imageUrl(comment.photo_url),
      publishedAt: date(comment.date),
      language: safeText(comment.language, 64),
      stats: metrics(comment),
    },
    media,
    links,
    transcript: { state: 'not_applicable' },
    warnings,
  };
}

function articleResult(post, identity) {
  if (
    !post ||
    !/^\d+$/.test(String(post.id)) ||
    (identity.slug && post.slug !== identity.slug) ||
    (identity.platformItemId && identity.platformItemId !== `post:${post.id}`)
  )
    return null;
  const paywalled = Boolean(post.audience && post.audience !== 'everyone');
  const parsed = htmlContent(
    paywalled ? '' : post.body_html || '',
    identity.canonicalUrl,
  );
  const media = [];
  for (const sourceUrl of [imageUrl(post.cover_image), ...parsed.images]) {
    if (sourceUrl && !media.some((entry) => entry.sourceUrl === sourceUrl))
      media.push({
        id: `substack-post-${post.id}-media-${media.length}`,
        type: 'image',
        sourceUrl,
        position: media.length,
      });
    if (media.length >= 48) break;
  }
  const video = Boolean(post.video_upload_id || post.videoUpload?.id);
  const podcast =
    !video &&
    post.type === 'podcast' &&
    Boolean(
      post.podcast_url || post.podcast_upload_id || post.podcast_duration,
    );
  if (podcast)
    media.push({
      id: `substack-post-${post.id}-audio`,
      type: 'audio',
      position: media.length,
      durationSeconds: count(post.podcast_duration),
      thumbnailSourceUrl: imageUrl(
        post.podcast_episode_image_url || post.podcast_art_url,
      ),
    });
  if (video)
    media.push({
      id: `substack-post-${post.id}-video`,
      type: 'video',
      position: media.length,
      durationSeconds: count(post.videoUpload?.duration),
      width: count(post.videoUpload?.width),
      height: count(post.videoUpload?.height),
      thumbnailSourceUrl: imageUrl(
        post.videoUpload?.thumbnail_url || post.cover_image,
      ),
    });
  const byline = post.publishedBylines?.[0] || {};
  const canonicalUrl =
    cleanCanonical(post.canonical_url) || identity.canonicalUrl;
  const publication =
    post.publication?.name ||
    byline.publicationUsers?.find(
      (entry) => String(entry.publication_id) === String(post.publication_id),
    )?.publication?.name ||
    identity.publication;
  const warnings = paywalled
    ? [
        issue(
          'SUBSTACK_PAYWALLED',
          'Only the public article preview is available.',
        ),
      ]
    : [];
  return {
    identity: { ...identity, platformItemId: `post:${post.id}`, canonicalUrl },
    resolvedUrl: canonicalUrl,
    content: {
      kind: 'article',
      title: safeText(post.title, 10_000),
      description: safeText(post.subtitle || post.description, 50_000),
      siteName: safeText(publication, 2000),
      body: paywalled ? safeText(post.truncated_body_text) : parsed.text,
      author: safeText(byline.name, 2000),
      authorId: String(byline.id || ''),
      authorHandle: safeText(byline.handle, 2000),
      authorUrl: byline.handle
        ? `https://substack.com/@${encodeURIComponent(byline.handle)}`
        : undefined,
      authorAvatar: imageUrl(byline.photo_url),
      publishedAt: date(post.post_date),
      language: safeText(post.language, 64),
      stats: metrics(post),
    },
    media,
    links: parsed.links
      .filter((url) => !url.startsWith(identity.canonicalUrl))
      .slice(0, 100)
      .map((canonicalUrl) => ({ type: 'linked_page', canonicalUrl })),
    transcript: { state: 'not_applicable' },
    warnings,
  };
}

export async function enrichSubstackUrl(value, options = {}) {
  let identity = identifySubstackUrl(value);
  if (!identity) throw new Error('Invalid Substack URL.');
  const fetchImpl = options.fetchImpl || fetch;
  if (identity.objectType === 'chat_thread') {
    let metadata = {};
    try {
      const page = await boundedGet(
        identity.canonicalUrl,
        fetchImpl,
        'text/html',
      );
      const candidate = pageMetadata(page.body);
      if (
        identifySubstackUrl(
          candidate.canonical || candidate['og:url'] || page.url,
        )?.platformItemId === identity.platformItemId
      )
        metadata = candidate;
    } catch {
      /* Gated chat still has a useful stable identity. */
    }
    return {
      identity,
      content: {
        kind: 'chat_thread',
        title: safeText(metadata['og:title'], 10_000) || 'Substack chat thread',
        description: safeText(metadata['og:description'], 50_000),
        siteName: safeText(metadata['og:site_name'], 2000),
        body: '',
      },
      media: [],
      links: [],
      transcript: { state: 'not_applicable' },
      warnings: [
        issue(
          'SUBSTACK_CHAT_AUTH_REQUIRED',
          'Chat messages are not available anonymously.',
        ),
      ],
    };
  }
  try {
    if (identity.objectType === 'note') {
      try {
        const response = await boundedGet(
          `https://substack.com/api/v1/reader/comment/${identity.platformItemId.slice(5)}`,
          fetchImpl,
        );
        const result = noteResult(JSON.parse(response.body), identity);
        if (result) return result;
      } catch {
        /* A bounded public page may still provide safe metadata. */
      }
      const page = await boundedGet(
        identity.canonicalUrl,
        fetchImpl,
        'text/html',
      );
      const metadata = pageMetadata(page.body);
      if (
        identifySubstackUrl(metadata.canonical || metadata['og:url'])
          ?.platformItemId !== identity.platformItemId
      )
        throw new Error(
          'Substack Note response did not match the requested ID.',
        );
      return {
        identity,
        content: {
          kind: 'note',
          body: metadata['og:description'] || metadata.description || '',
        },
        media: [],
        links: [],
        transcript: { state: 'not_applicable' },
        warnings: [
          issue(
            'SUBSTACK_SCHEMA_CHANGED',
            'Only public page metadata was available for this Note.',
          ),
        ],
      };
    }
    if (!identity.slug) {
      const page = await boundedGet(
        identity.canonicalUrl,
        fetchImpl,
        'text/html',
      );
      const metadata = pageMetadata(page.body);
      const resolved = [metadata.canonical, metadata['og:url'], page.url]
        .map(identifySubstackUrl)
        .find((candidate) => candidate?.slug);
      if (resolved?.slug)
        identity = {
          ...resolved,
          sourceUrl: identity.sourceUrl,
          platformItemId: identity.platformItemId,
        };
    }
    if (identity.slug && identity.publication) {
      const response = await boundedGet(
        `https://${identity.publication}.substack.com/api/v1/posts/${encodeURIComponent(identity.slug)}`,
        fetchImpl,
      );
      const result = articleResult(JSON.parse(response.body), identity);
      if (result) return result;
      throw new Error(
        'Substack article response did not match the requested post.',
      );
    }
    throw new Error('Substack publication slug was not publicly discoverable.');
  } catch (error) {
    const reason = String(error?.message || '');
    const code = /redirect|response host|request host/i.test(reason)
      ? 'INVALID_REDIRECT'
      : /capture limit|exceeds/i.test(reason)
        ? 'RESPONSE_TOO_LARGE'
        : /abort|timeout/i.test(reason)
          ? 'NETWORK_TIMEOUT'
          : /HTTP 429/i.test(reason)
            ? 'NETWORK_RATE_LIMITED'
            : 'SUBSTACK_PUBLIC_DATA_UNAVAILABLE';
    return {
      identity,
      content: { kind: identity.objectType, body: '' },
      media: [],
      links: [],
      transcript: { state: 'not_applicable' },
      warnings: [
        issue(
          code,
          code === 'INVALID_REDIRECT'
            ? 'The source redirected outside supported Substack hosts.'
            : 'Public Substack metadata is temporarily unavailable.',
          /HTTP 429|HTTP 5\d\d|abort|network|fetch/i.test(
            String(error?.message),
          ),
        ),
      ],
    };
  }
}
