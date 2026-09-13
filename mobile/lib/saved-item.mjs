const ITEM_TYPES = new Set(['note', 'link', 'social']);
const PROCESS_STATUSES = new Set([
  'pending',
  'processing',
  'complete',
  'partial',
  'failed',
]);

export const MAX_MEDIA = 50;
export const MAX_COMMENTS = 500;
export const MAX_TRANSCRIPT_LENGTH = 1024 * 1024;

function text(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function number(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function isoDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function compact(object) {
  return Object.fromEntries(
    Object.entries(object).filter(
      ([, value]) => value !== null && value !== undefined,
    ),
  );
}

function mediaEntry(entry, index) {
  const transcript = entry.transcript || null;
  return compact({
    id: text(entry.id) || `media-${index + 1}`,
    type: text(entry.type || entry.kind) || 'image',
    sourceUrl: text(entry.sourceUrl || entry.remoteUrl),
    storagePath: text(entry.storagePath),
    thumbnailSourceUrl: text(entry.thumbnailSourceUrl || entry.thumbnailUrl),
    thumbnailStoragePath: text(entry.thumbnailStoragePath),
    width: number(entry.width),
    height: number(entry.height),
    durationSeconds: number(entry.durationSeconds),
    altText: text(entry.altText),
    position: number(entry.position) ?? index,
    transcript: transcript
      ? compact({
          status: text(transcript.status || transcript.state) || 'partial',
          text: text(transcript.text)?.slice(0, MAX_TRANSCRIPT_LENGTH),
          language: text(transcript.language),
          segments: Array.isArray(transcript.segments)
            ? transcript.segments
            : [],
        })
      : undefined,
  });
}

function optionalMedia(entries) {
  if (!Array.isArray(entries)) return undefined;
  const media = entries
    .slice(0, MAX_MEDIA)
    .map(mediaEntry)
    .filter((entry) => entry.sourceUrl);
  return media.length ? media : undefined;
}

function linksFrom(result) {
  return (result.links || result.relations || [])
    .map((entry) =>
      compact({
        type: text(entry.type) || 'related',
        url: text(entry.url || entry.canonicalUrl || entry.originalUrl),
        title: text(entry.title || entry.content?.title),
        description: text(
          entry.description || entry.content?.body || entry.text,
        ),
      }),
    )
    .filter((entry) => entry.url);
}

function commentsFrom(result) {
  const provided = result.comments || result.conversation;
  const candidates = Array.isArray(provided?.items)
    ? provided.items
    : (result.relations || []).filter(
        (entry) =>
          /comment|reply|conversation/i.test(entry.type || '') &&
          (entry.text || entry.content?.body),
      );
  const items = candidates.slice(0, MAX_COMMENTS).map((entry, index) =>
    compact({
      id: text(entry.id || entry.objectId),
      parentId: text(entry.parentId),
      author:
        entry.author || entry.authorName || entry.content?.author
          ? compact({
              platformId: text(entry.author?.platformId || entry.authorId),
              name: text(
                entry.author?.name ||
                  entry.authorName ||
                  entry.content?.author ||
                  entry.author,
              ),
              handle: text(
                entry.author?.handle ||
                  entry.authorHandle ||
                  entry.content?.authorHandle,
              ),
              profileUrl: text(
                entry.author?.profileUrl ||
                  entry.authorUrl ||
                  entry.content?.authorUrl,
              ),
            })
          : undefined,
      text: text(entry.text || entry.content?.body) || '',
      createdAt: isoDate(
        entry.createdAt || entry.publishedAt || entry.content?.publishedAt,
      ),
      likes: number(entry.likes ?? entry.content?.stats?.likes),
      position: number(entry.position) ?? index,
      media: optionalMedia(entry.media),
    }),
  );
  if (!items.length) return undefined;
  const reportedCount = number(
    provided?.reportedCount ?? provided?.reportedReplyCount,
  );
  const truncated =
    Boolean(provided?.truncated) ||
    candidates.length > MAX_COMMENTS ||
    (reportedCount !== null && reportedCount > items.length);
  return {
    status: provided?.status || (truncated ? 'partial' : 'complete'),
    capturedCount: items.length,
    reportedCount,
    truncated,
    items,
  };
}

function articlesFrom(result) {
  const articles = [];
  const visit = (children, parentUrl) => {
    for (const child of children || []) {
      if (
        child.identity?.objectType === 'article' &&
        child.identity.canonicalUrl
      ) {
        articles.push(
          compact({
            url: text(child.identity.canonicalUrl),
            sourcePostUrl: text(parentUrl),
            title: text(child.content?.title),
            text: text(child.content?.body)?.slice(0, 100_000),
            author: text(child.content?.author),
            publishedAt: isoDate(child.content?.publishedAt),
            modifiedAt: isoDate(child.content?.modifiedAt),
            links: Array.isArray(child.links)
              ? child.links.slice(0, 50)
              : undefined,
            media: (child.media || [])
              .slice(0, MAX_MEDIA)
              .map(mediaEntry)
              .filter((entry) => entry.sourceUrl),
          }),
        );
      }
      visit(child.relatedItems, child.identity?.canonicalUrl || parentUrl);
    }
  };
  visit(result.relatedItems, result.identity?.canonicalUrl);
  return articles.slice(0, 3);
}

function engagementFrom(content, capturedAt) {
  const stats = content?.stats || {};
  const engagement = compact({
    views: number(stats.views),
    likes: number(stats.likes),
    comments: number(stats.comments ?? stats.replies),
    shares: number(stats.shares),
    reposts: number(stats.reposts ?? stats.retweets),
    quotes: number(stats.quotes),
    saves: number(stats.saves ?? stats.bookmarks),
  });
  return Object.keys(engagement).length
    ? { ...engagement, capturedAt: capturedAt || new Date().toISOString() }
    : undefined;
}

export function canonicalPayloadFromExtraction(result, previous = {}) {
  const content = result.content || {};
  const body = text(content.text || content.body);
  const title = text(content.title);
  const contentText = body && body !== title ? body : undefined;
  const media = (result.media || []).slice(0, MAX_MEDIA).map(mediaEntry);
  const articles = articlesFrom(result);
  const links = linksFrom(result);
  for (const article of articles)
    if (!links.some((link) => link.url === article.url))
      links.push(
        compact({ type: 'article', url: article.url, title: article.title }),
      );

  if (result.transcript?.text && media.length) {
    const target = media.find((entry) => entry.type === 'video') || media[0];
    target.transcript = compact({
      status:
        text(result.transcript.status || result.transcript.state) || 'complete',
      text: text(result.transcript.text)?.slice(0, MAX_TRANSCRIPT_LENGTH),
      language: text(result.transcript.language),
      segments: Array.isArray(result.transcript.segments)
        ? result.transcript.segments
        : [],
    });
  }

  const issues = [];
  for (const warning of result.warnings || []) {
    issues.push({
      stage: warning.stage || 'extraction',
      code: warning.code || 'PUBLIC_DATA_LIMITED',
      message: String(warning.message || warning),
      retryable: warning.retryable ?? true,
    });
  }

  const payload = compact({
    schemaVersion: 1,
    content:
      contentText || content.kind || title
        ? compact({
            kind: text(content.kind),
            text: contentText,
            title,
            description: text(content.description),
            siteName: text(content.siteName),
            createdAt: isoDate(content.createdAt || content.publishedAt),
            language: text(content.language),
          })
        : undefined,
    author:
      content.author || content.authorHandle
        ? compact({
            platformId: text(content.authorId),
            name: text(content.author),
            handle: text(content.authorHandle),
            profileUrl: text(content.authorUrl),
            followers: number(content.followers),
            avatar: content.authorAvatar
              ? { sourceUrl: text(content.authorAvatar) }
              : undefined,
          })
        : undefined,
    engagement: engagementFrom(content, result.capturedAt),
    media: media.length ? media : undefined,
    annotationMedia: previous.annotationMedia,
    comments: commentsFrom(result),
    links: links.length ? links : undefined,
    articles: articles.length ? articles : undefined,
    processing: {
      processorVersion: 1,
      attempts: (previous.processing?.attempts || 0) + 1,
      lastAttemptAt: new Date().toISOString(),
      issues,
    },
  });
  if ((result.warnings || []).some((warning) => warning.retryable)) {
    if (!payload.content?.text && previous.content?.text)
      payload.content = previous.content;
    for (const key of [
      'content',
      'author',
      'engagement',
      'media',
      'comments',
      'links',
    ]) {
      if (!payload[key] && previous[key]) payload[key] = previous[key];
    }
  }
  return payload;
}

export function normalizeSavedItem(input) {
  const legacy = input?.payload || {};
  const identity = legacy.identity || {
    platform: input.platform,
    platformItemId: input.platformItemId,
    canonicalUrl: input.canonicalUrl,
    sourceUrl: input.sourceUrl,
    objectType: 'post',
  };
  const sourceUrl = text(
    input.sourceUrl || legacy.capture?.submitted_url || legacy.submitted_url,
  );
  const platform = text(input.platform || identity.platform);
  const itemType = ITEM_TYPES.has(input.itemType)
    ? input.itemType
    : platform && platform !== 'web'
      ? 'social'
      : sourceUrl
        ? 'link'
        : 'note';
  const legacyJob = legacy.jobs?.enrichment;
  const processStatus = PROCESS_STATUSES.has(input.processStatus)
    ? input.processStatus
    : legacyJob?.state === 'running'
      ? 'processing'
      : PROCESS_STATUSES.has(legacyJob?.state)
        ? legacyJob.state
        : itemType !== 'note'
          ? 'pending'
          : 'complete';
  const isGenericCapture =
    legacy.kind === 'share_capture' && sourceUrl && !identity.platform;
  const canonicalPayload =
    legacy.schemaVersion === 1
      ? legacy
      : isGenericCapture ||
          (legacy.kind === 'share_capture' &&
            ['pending', 'running'].includes(legacyJob?.state))
        ? { schemaVersion: 1 }
        : itemType !== 'note'
          ? canonicalPayloadFromExtraction(legacy, {})
          : { schemaVersion: 1 };
  const annotation =
    text(
      input.annotation ?? (itemType === 'note' ? legacy.text : legacy.comment),
    ) || '';

  return {
    ...input,
    _capture:
      itemType !== 'note'
        ? {
            sourceUrl: input._capture?.sourceUrl || sourceUrl,
            source: input._capture?.source || text(legacy.source) || platform,
            receipt: input._capture?.receipt || legacy.capture,
            identity: { ...identity, ...input._capture?.identity, platform },
            state:
              input._capture?.state ||
              legacyJob?.state ||
              input.processStatus ||
              'pending',
            attempts: input._capture?.attempts || legacyJob?.attempts || 0,
          }
        : undefined,
    itemType,
    platform: itemType === 'social' ? platform : null,
    sourceUrl,
    canonicalUrl: isGenericCapture
      ? null
      : text(
          input.canonicalUrl ||
            identity.canonicalUrl ||
            (identity.platform === 'reddit' ? null : sourceUrl),
        ),
    platformItemId: text(
      input.platformItemId || identity.platformItemId || identity.objectId,
    ),
    processStatus,
    annotation,
    payload: canonicalPayload,
    tags: Array.isArray(input.tags) ? input.tags : [],
    listId: String(input.listId || (input.archived ? '4' : '1')),
    createdAt: input.createdAt || input.created_at,
    updatedAt: input.updatedAt || input.updated_at,
  };
}

export function applySavedItemChanges(current, changes, updatedAt) {
  const { text, ...directChanges } = changes;
  return normalizeSavedItem({
    ...current,
    ...directChanges,
    updatedAt,
    annotation: Object.hasOwn(directChanges, 'annotation')
      ? directChanges.annotation
      : text === undefined
        ? current.annotation
        : text,
  });
}

export function validateSavedItem(item) {
  const issues = [];
  if (!ITEM_TYPES.has(item.itemType)) issues.push('invalid itemType');
  if (!PROCESS_STATUSES.has(item.processStatus))
    issues.push('invalid processStatus');
  if (item.itemType === 'social' && !item.platform)
    issues.push('social item requires platform');
  if (item.payload?.schemaVersion !== 1)
    issues.push('invalid payload schemaVersion');
  if ((item.payload?.media || []).length > MAX_MEDIA)
    issues.push('too many media items');
  if ((item.payload?.annotationMedia || []).length > MAX_MEDIA)
    issues.push('too many annotation images');
  if (
    (item.payload?.annotationMedia || []).some(
      (media) => media.type !== 'image',
    )
  )
    issues.push('annotation media must be images');
  if ((item.payload?.comments?.items || []).length > MAX_COMMENTS)
    issues.push('too many comments');
  const allMedia = [
    ...(item.payload?.media || []),
    ...(item.payload?.annotationMedia || []),
    ...(item.payload?.comments?.items || []).flatMap(
      (comment) => comment.media || [],
    ),
    ...(item.payload?.articles || []).flatMap((article) => article.media || []),
  ];
  const transcriptBytes = allMedia.reduce(
    (total, media) =>
      total +
      new TextEncoder().encode(media.transcript?.text || '').length +
      new TextEncoder().encode(JSON.stringify(media.transcript?.segments || []))
        .length,
    0,
  );
  if (transcriptBytes > MAX_TRANSCRIPT_LENGTH)
    issues.push('transcript exceeds 1 MiB');
  return issues;
}

export function writableSavedItem(item) {
  const normalized = normalizeSavedItem(item);
  const issues = validateSavedItem(normalized);
  if (issues.length)
    throw new Error(`Invalid saved item: ${issues.join(', ')}`);
  return {
    itemType: normalized.itemType,
    platform: normalized.platform,
    sourceUrl: normalized.sourceUrl,
    canonicalUrl: normalized.canonicalUrl,
    platformItemId: normalized.platformItemId,
    processStatus: normalized.processStatus,
    annotation: normalized.annotation,
    payload: normalized.payload,
    tags: normalized.tags,
    listId: normalized.listId,
    ...(normalized._rawExtraction
      ? { rawExtraction: normalized._rawExtraction }
      : {}),
  };
}

export function writableSavedItemUpdate(item, changes) {
  if (item.itemType !== 'link') {
    const body = writableSavedItem({ ...item, ...changes });
    if (
      item.itemType === 'social' &&
      !body.payload.annotationMedia?.length &&
      !item.payload?.annotationMedia?.length
    ) {
      const { annotationMedia, ...payload } = body.payload;
      return { ...body, payload };
    }
    return body;
  }
  const normalized = normalizeSavedItem({ ...item, ...changes });
  const issues = validateSavedItem(normalized);
  if (issues.length)
    throw new Error(`Invalid saved item: ${issues.join(', ')}`);
  return {
    annotation: normalized.annotation,
    tags: normalized.tags,
    listId: normalized.listId,
    ...(normalized.payload.annotationMedia !== undefined
      ? {
          payload: {
            schemaVersion: 1,
            annotationMedia: normalized.payload.annotationMedia,
          },
        }
      : {}),
  };
}
