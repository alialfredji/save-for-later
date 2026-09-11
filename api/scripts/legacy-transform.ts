import { createHash } from 'node:crypto';
import { createSavedItemSchema, type CanonicalPayload } from '../src/contracts/saved-item.js';

export type LegacyRow = {
  id: string | number;
  user_id: string;
  created_at: string | Date;
  updated_at: string | Date;
  payload: unknown;
  tags: unknown;
};

export type MigratedRow = {
  id: string;
  item_type: 'note' | 'link' | 'social';
  platform: string | null;
  source_url: string | null;
  canonical_url: string | null;
  platform_item_id: string | null;
  process_status: 'complete' | 'partial' | 'failed';
  annotation: string;
  payload: CanonicalPayload;
  tags: string[];
  created_at: string;
  updated_at: string;
};

const SUPPORTED_PLATFORMS = new Set([
  'instagram',
  'tiktok',
  'linkedin',
  'threads',
  'x',
  'youtube',
]);

const PLATFORM_HOSTS: Array<[RegExp, string]> = [
  [/(^|\.)instagram\.com$/i, 'instagram'],
  [/(^|\.)tiktok\.com$/i, 'tiktok'],
  [/(^|\.)linkedin\.com$|^lnkd\.in$/i, 'linkedin'],
  [/(^|\.)threads\.(net|com)$/i, 'threads'],
  [/(^|\.)(x|twitter)\.com$/i, 'x'],
  [/(^|\.)youtube\.com$|^youtu\.be$/i, 'youtube'],
];

type JsonObject = Record<string, unknown>;

function object(value: unknown): JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

function at(root: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((value, key) => object(value)[key], root);
}

function firstString(root: unknown, paths: string[]): string | undefined {
  for (const path of paths) {
    const value = at(root, path);
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

function firstNumber(root: unknown, paths: string[]): number | undefined {
  for (const path of paths) {
    const value = at(root, path);
    const number = typeof value === 'number' ? value : Number(value);
    if (value !== null && value !== '' && Number.isFinite(number) && number >= 0) {
      return Math.floor(number);
    }
  }
  return undefined;
}

function safeUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function platformFor(payload: JsonObject, url?: string): string | null {
  const source = firstString(payload, [
    'platform',
    'source',
    'identity.platform',
    'capture.platform',
  ])?.toLowerCase();
  const alias = source === 'twitter' ? 'x' : source;
  if (alias && SUPPORTED_PLATFORMS.has(alias)) return alias;
  if (!url) return null;
  const host = new URL(url).hostname;
  return PLATFORM_HOSTS.find(([pattern]) => pattern.test(host))?.[1] ?? null;
}

function platformItemId(payload: JsonObject): string | null {
  return (
    firstString(payload, [
      'platformItemId',
      'platform_item_id',
      'identity.platformItemId',
      'identity.objectId',
      'identity.id',
      'post.id',
      'video.id',
      'item.id',
      'id',
    ]) ?? null
  );
}

function contentText(payload: JsonObject): string | undefined {
  const values = [
    'content.text',
    'content.title',
    'content.body',
    'content.description',
    'title',
    'headline',
    'body',
    'caption',
    'description',
    'post.text',
    'item.title',
    'oembed.title',
  ]
    .map((path) => firstString(payload, [path]))
    .filter((value): value is string => Boolean(value));
  return [...new Set(values)].join('\n\n') || undefined;
}

function author(payload: JsonObject): CanonicalPayload['author'] {
  const source = object(at(payload, 'author'));
  const name = firstString(source, ['name', 'displayName', 'title']) ??
    firstString(payload, ['content.author', 'content.authorName']);
  const handle = firstString(source, ['handle', 'username', 'uniqueId']);
  const platformId = firstString(source, ['platformId', 'id']);
  const profileUrl = safeUrl(firstString(source, ['profileUrl', 'url']));
  const avatarUrl = safeUrl(firstString(source, ['avatar.sourceUrl', 'avatarUrl', 'avatar', 'thumbnailUrl']));
  if (!name && !handle && !platformId && !profileUrl && !avatarUrl) return undefined;
  return {
    ...(platformId ? { platformId } : {}),
    ...(name ? { name } : {}),
    ...(handle ? { handle } : {}),
    ...(profileUrl ? { profileUrl } : {}),
    ...(avatarUrl ? { avatar: { sourceUrl: avatarUrl } } : {}),
  };
}

function engagement(payload: JsonObject, capturedAt: string): CanonicalPayload['engagement'] {
  const fields = {
    views: ['engagement.views', 'stats.views', 'stats.viewCount', 'viewCount', 'playCount'],
    likes: ['engagement.likes', 'stats.likes', 'stats.likeCount', 'likeCount', 'diggCount'],
    comments: ['engagement.comments', 'stats.comments', 'stats.commentCount', 'commentCount', 'replyCount'],
    shares: ['engagement.shares', 'stats.shares', 'stats.shareCount', 'shareCount'],
    reposts: ['engagement.reposts', 'stats.reposts', 'stats.retweetCount', 'retweetCount'],
    quotes: ['engagement.quotes', 'stats.quotes', 'stats.quoteCount', 'quoteCount'],
    saves: ['engagement.saves', 'stats.saves', 'stats.collectCount', 'collectCount', 'bookmarkCount'],
  } as const;
  const values = Object.fromEntries(
    Object.entries(fields)
      .map(([key, paths]) => [key, firstNumber(payload, [...paths])] as const)
      .filter(([, value]) => value !== undefined),
  );
  return Object.keys(values).length ? { ...values, capturedAt } : undefined;
}

function media(payload: JsonObject, rowId: string): CanonicalPayload['media'] {
  const candidates: Array<{ value: unknown; forcedType?: 'image' | 'video' | 'audio' }> = [];
  const append = (value: unknown, forcedType?: 'image' | 'video' | 'audio') => {
    if (Array.isArray(value)) value.forEach((entry) => candidates.push({ value: entry, forcedType }));
  };
  append(payload.media);
  append(payload.images, 'image');
  append(payload.videos, 'video');
  if (!candidates.length) {
    const image = firstString(payload, ['image', 'imageUrl', 'thumbnailUrl']);
    const video = firstString(payload, ['video', 'videoUrl', 'playUrl']);
    if (image) candidates.push({ value: image, forcedType: 'image' });
    if (video) candidates.push({ value: video, forcedType: 'video' });
  }

  const normalized = candidates.slice(0, 50).flatMap(({ value, forcedType }, position) => {
    const item = object(value);
    const sourceUrl = safeUrl(
      typeof value === 'string'
        ? value
        : firstString(item, [
            'sourceUrl',
            'url',
            'src',
            'remoteUrl',
            'playUrl',
            'displayUrl',
          ]),
    );
    if (!sourceUrl) return [];
    const rawType = firstString(item, ['type', 'mediaType'])?.toLowerCase();
    const type = forcedType ?? (rawType === 'video' || rawType === 'audio' ? rawType : 'image');
    const thumbnailSourceUrl = safeUrl(firstString(item, ['thumbnailSourceUrl', 'thumbnailUrl', 'poster']));
    const transcriptText = type === 'video'
      ? firstString(item, ['transcript.text', 'transcript', 'subtitles.text'])
      : undefined;
    return [{
      id: firstString(item, ['id']) ?? `legacy-${rowId}-${position}`,
      type,
      sourceUrl,
      ...(thumbnailSourceUrl ? { thumbnailSourceUrl } : {}),
      ...(firstNumber(item, ['width']) !== undefined ? { width: firstNumber(item, ['width']) } : {}),
      ...(firstNumber(item, ['height']) !== undefined ? { height: firstNumber(item, ['height']) } : {}),
      ...(firstNumber(item, ['durationSeconds', 'duration']) !== undefined
        ? { durationSeconds: firstNumber(item, ['durationSeconds', 'duration']) }
        : {}),
      ...(firstString(item, ['altText', 'alt']) ? { altText: firstString(item, ['altText', 'alt']) } : {}),
      position,
      ...(transcriptText
        ? { transcript: { status: 'complete' as const, text: transcriptText, segments: [] } }
        : {}),
    }];
  });

  const topLevelTranscript = firstString(payload, ['transcript.text', 'transcript', 'subtitles.text']);
  if (topLevelTranscript) {
    const video = normalized.find((entry) => entry.type === 'video' && !entry.transcript);
    if (video) video.transcript = { status: 'complete', text: topLevelTranscript, segments: [] };
  }
  return normalized.length ? normalized : undefined;
}

function comments(payload: JsonObject): CanonicalPayload['comments'] {
  const source = Array.isArray(payload.comments)
    ? payload.comments
    : Array.isArray(object(payload.comments).items)
      ? (object(payload.comments).items as unknown[])
      : Array.isArray(payload.replies)
        ? payload.replies
        : Array.isArray(object(payload.conversation).items)
          ? (object(payload.conversation).items as unknown[])
          : Array.isArray(object(payload.conversation).replies)
            ? (object(payload.conversation).replies as unknown[])
            : [];
  if (!source.length) return undefined;
  const items = source.slice(0, 500).flatMap((value, position) => {
    const item = object(value);
    const text = firstString(item, ['text', 'body', 'content']);
    if (!text) return [];
    const createdAt = firstString(item, ['createdAt', 'created_at']);
    return [{
      ...(firstString(item, ['id']) ? { id: firstString(item, ['id']) } : {}),
      ...(firstString(item, ['parentId', 'parent_id']) ? { parentId: firstString(item, ['parentId', 'parent_id']) } : {}),
      text,
      ...(createdAt ? { createdAt: new Date(createdAt).toISOString() } : {}),
      ...(firstNumber(item, ['likes', 'likeCount']) !== undefined
        ? { likes: firstNumber(item, ['likes', 'likeCount']) }
        : {}),
      position,
    }];
  });
  if (!items.length) return undefined;
  const reportedCount = firstNumber(payload, [
    'comments.reportedCount',
    'commentCount',
    'replyCount',
    'stats.commentCount',
    'conversation.reportedCount',
  ]);
  const truncated = source.length > 500 || (reportedCount !== undefined && reportedCount > items.length);
  return {
    status: truncated ? 'partial' : 'complete',
    capturedCount: items.length,
    ...(reportedCount !== undefined ? { reportedCount } : {}),
    truncated,
    items,
  };
}

function links(payload: JsonObject): CanonicalPayload['links'] {
  const source = Array.isArray(payload.links)
    ? payload.links
    : Array.isArray(payload.relations)
      ? payload.relations
      : [];
  const normalized = source.slice(0, 500).flatMap((value) => {
    const item = object(value);
    const url = safeUrl(
      typeof value === 'string'
        ? value
        : firstString(item, ['url', 'href', 'canonicalUrl']),
    );
    if (!url) return [];
    const rawType = firstString(item, ['type']);
    const type = rawType === 'canonical' || rawType === 'related' ? rawType : 'mentioned';
    return [{
      type,
      url,
      ...(firstString(item, ['title']) ? { title: firstString(item, ['title']) } : {}),
      ...(firstString(item, ['description']) ? { description: firstString(item, ['description']) } : {}),
    }];
  });
  return normalized.length ? normalized : undefined;
}

export function transformLegacyRow(row: LegacyRow): MigratedRow {
  const payload = object(row.payload);
  const createdAt = new Date(row.created_at).toISOString();
  const updatedAt = new Date(row.updated_at).toISOString();
  const sourceUrl = safeUrl(firstString(payload, [
    'sourceUrl',
    'source_url',
    'url',
    'submitted_url',
    'identity.sourceUrl',
    'identity.url',
    'capture.sourceUrl',
    'capture.submitted_url',
    'canonicalUrl',
  ]));
  const canonicalUrl = safeUrl(firstString(payload, [
    'canonicalUrl',
    'canonical_url',
    'resolved_url',
    'identity.canonicalUrl',
  ]));
  const platform = platformFor(payload, sourceUrl);
  const itemType = sourceUrl ? (platform ? 'social' : 'link') : 'note';
  const annotation = itemType === 'note'
    ? firstString(payload, ['text', 'annotation', 'note']) ?? ''
    : firstString(payload, ['annotation', 'note']) ?? '';
  const normalizedMedia = media(payload, String(row.id));
  const normalizedComments = comments(payload);
  const normalizedText = itemType === 'note' ? undefined : contentText(payload);
  const issues: NonNullable<CanonicalPayload['processing']>['issues'] = [];

  if (itemType !== 'note' && !normalizedText && !normalizedMedia?.length) {
    issues.push({
      stage: 'content',
      code: 'LEGACY_CONTENT_UNAVAILABLE',
      message: 'The legacy row did not contain normalized source content or media.',
      retryable: false,
    });
  }
  if (row.payload === null || typeof row.payload !== 'object' || Array.isArray(row.payload)) {
    issues.push({
      stage: 'source',
      code: 'LEGACY_PAYLOAD_INVALID',
      message: 'The legacy payload was not an object.',
      retryable: false,
    });
  }
  const warnings = Array.isArray(payload.warnings) ? payload.warnings : [];
  for (const warning of warnings.slice(0, 50)) {
    const value = object(warning);
    issues.push({
      stage: 'source',
      code: 'LEGACY_WARNING',
      message: (
        (typeof warning === 'string' ? warning : firstString(value, ['message'])) ??
        'The legacy capture recorded a warning.'
      ).slice(0, 2000),
      retryable: false,
    });
  }
  const enrichmentState = firstString(payload, ['jobs.enrichment.state']);
  if (enrichmentState === 'failed' || enrichmentState === 'pending' || enrichmentState === 'running') {
    issues.push({
      stage: 'source',
      code: 'LEGACY_PROCESSING_INCOMPLETE',
      message: `Legacy enrichment state was ${enrichmentState} at migration time.`,
      retryable: enrichmentState !== 'failed',
    });
  }
  if (firstString(payload, ['transcript.state', 'transcript.status']) === 'failed') {
    issues.push({
      stage: 'transcript',
      code: 'TRANSCRIPT_UNAVAILABLE',
      message: 'The legacy transcript job failed.',
      retryable: true,
    });
  }

  const canonicalPayload: CanonicalPayload = {
    schemaVersion: 1,
    ...(normalizedText ? {
      content: {
        text: normalizedText,
        ...(firstString(payload, ['content.createdAt', 'publishedAt', 'createdAt'])
          ? { createdAt: new Date(firstString(payload, ['content.createdAt', 'publishedAt', 'createdAt'])!).toISOString() }
          : {}),
      },
    } : {}),
    ...(author(payload) ? { author: author(payload) } : {}),
    ...(engagement(payload, updatedAt) ? { engagement: engagement(payload, updatedAt) } : {}),
    ...(normalizedMedia ? { media: normalizedMedia } : {}),
    ...(normalizedComments ? { comments: normalizedComments } : {}),
    ...(links(payload) ? { links: links(payload) } : {}),
    ...(issues.length ? {
      processing: {
        processorVersion: 1,
        attempts: 1,
        lastAttemptAt: updatedAt,
        issues,
      },
    } : {}),
  };
  const processStatus = issues.some((issue) => issue.code === 'LEGACY_PAYLOAD_INVALID')
    ? 'failed'
    : issues.length || normalizedComments?.status === 'partial'
      ? 'partial'
      : 'complete';
  const tags = Array.isArray(row.tags)
    ? row.tags.filter((tag): tag is string => typeof tag === 'string' && tag.length > 0).slice(0, 100)
    : [];

  createSavedItemSchema.parse({
    itemType,
    platform,
    sourceUrl: sourceUrl ?? null,
    canonicalUrl: canonicalUrl ?? sourceUrl ?? null,
    platformItemId: platform ? platformItemId(payload) : null,
    processStatus,
    annotation,
    payload: canonicalPayload,
    tags,
  });

  return {
    id: String(row.id),
    item_type: itemType,
    platform,
    source_url: sourceUrl ?? null,
    canonical_url: canonicalUrl ?? sourceUrl ?? null,
    platform_item_id: platform ? platformItemId(payload) : null,
    process_status: processStatus,
    annotation,
    payload: canonicalPayload,
    tags,
    created_at: createdAt,
    updated_at: updatedAt,
  };
}

export function fixtureDigest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
