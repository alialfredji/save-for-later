import { z } from 'zod';
import { ApiError } from '../errors.js';

export const MAX_MEDIA_ITEMS = 50;
export const MAX_COMMENTS = 500;
export const MAX_TRANSCRIPT_BYTES = 1024 * 1024;

const boundedString = z.string().max(100_000);
const nullableUrl = z.url().max(4096).nullable().optional();
const nullableString = (max = 2000) => z.string().max(max).nullable().optional();
const isoDate = z.iso.datetime({ offset: true });

const transcriptSchema = z.object({
  status: z.string().min(1).max(64),
  text: z.string().max(MAX_TRANSCRIPT_BYTES).optional(),
  language: nullableString(64),
  segments: z.array(z.record(z.string(), z.unknown())).max(10_000).optional(),
}).strict();

const videoJobState = z.enum(['pending', 'running', 'complete', 'partial', 'failed', 'unavailable', 'not_applicable']);
const videoError = z.object({ code: z.string().max(64), message: z.string().max(300) }).strict().nullable();
const videoTelemetry = z.object({
  bytes: z.number().int().nonnegative(),
  download_ms: z.number().int().nonnegative(),
  recognition_ms: z.number().int().nonnegative(),
  total_ms: z.number().int().nonnegative(),
}).strict();
const videoTranscript = z.object({
  state: videoJobState,
  engine: z.literal('apple_speech_transcriber'),
  text: z.string().max(MAX_TRANSCRIPT_BYTES),
  items: z.array(z.object({
    media_index: z.number().int().nonnegative().max(MAX_MEDIA_ITEMS - 1),
    state: z.enum(['pending', 'running', 'complete', 'failed']),
    text: z.string().max(MAX_TRANSCRIPT_BYTES),
    error: videoError,
    telemetry: videoTelemetry.optional(),
  }).strict()).max(MAX_MEDIA_ITEMS),
}).strict();

const authorSchema = z.object({
  platformId: nullableString(),
  name: nullableString(),
  handle: nullableString(),
  profileUrl: nullableUrl,
  followers: z.number().int().nonnegative().nullable().optional(),
  avatar: z.object({ sourceUrl: z.url().max(4096), storagePath: nullableString(1024) }).strict().optional(),
}).strict();

const mediaSchema = z.object({
  id: z.string().min(1).max(256),
  type: z.string().min(1).max(64),
  sourceUrl: nullableUrl,
  storagePath: nullableString(1024),
  thumbnailSourceUrl: nullableUrl,
  thumbnailStoragePath: nullableString(1024),
  width: z.number().int().nonnegative().nullable().optional(),
  height: z.number().int().nonnegative().nullable().optional(),
  durationSeconds: z.number().nonnegative().nullable().optional(),
  altText: nullableString(10_000),
  position: z.number().int().nonnegative(),
  transcript: transcriptSchema.optional(),
}).strict();

const annotationImageSchema = mediaSchema.extend({ type: z.literal('image') });

const commentSchema = z.object({
  id: nullableString(),
  parentId: nullableString(),
  author: authorSchema.omit({ avatar: true, followers: true }).optional(),
  text: boundedString,
  createdAt: isoDate.nullable().optional(),
  likes: z.number().int().nonnegative().nullable().optional(),
  position: z.number().int().nonnegative(),
  media: z.array(mediaSchema).max(MAX_MEDIA_ITEMS).optional(),
}).strict();

export const payloadSchema = z.object({
  schemaVersion: z.literal(1),
  content: z.object({
    kind: z.enum(['note', 'article', 'chat_thread']).optional(),
    text: boundedString.optional(),
    title: nullableString(10_000),
    description: nullableString(50_000),
    siteName: nullableString(2000),
    createdAt: isoDate.nullable().optional(),
    language: nullableString(64),
  }).strict().optional(),
  author: authorSchema.optional(),
  engagement: z.object({
    views: z.number().int().nonnegative().nullable().optional(),
    likes: z.number().int().nonnegative().nullable().optional(),
    score: z.number().int().nullable().optional(),
    comments: z.number().int().nonnegative().nullable().optional(),
    shares: z.number().int().nonnegative().nullable().optional(),
    reposts: z.number().int().nonnegative().nullable().optional(),
    quotes: z.number().int().nonnegative().nullable().optional(),
    saves: z.number().int().nonnegative().nullable().optional(),
    capturedAt: isoDate,
  }).strict().optional(),
  media: z.array(mediaSchema).max(MAX_MEDIA_ITEMS).optional(),
  annotationMedia: z.array(annotationImageSchema).max(MAX_MEDIA_ITEMS).optional(),
  transcript: videoTranscript.optional(),
  jobs: z.object({ transcription: z.object({
    state: videoJobState,
    attempts: z.number().int().nonnegative(),
    updated_at: isoDate,
    error: videoError,
  }).strict() }).strict().optional(),
  comments: z.object({
    status: z.string().min(1).max(64),
    capturedCount: z.number().int().nonnegative(),
    reportedCount: z.number().int().nonnegative().nullable().optional(),
    truncated: z.boolean(),
    items: z.array(commentSchema).max(MAX_COMMENTS),
  }).strict().optional(),
  links: z.array(z.object({
    type: z.string().min(1).max(64),
    url: z.url().max(4096),
    title: nullableString(10_000),
    description: nullableString(50_000),
  }).strict()).max(500).optional(),
  articles: z.array(z.object({
    url: z.url().max(4096),
    sourcePostUrl: nullableUrl,
    title: nullableString(10_000),
    text: boundedString.optional(),
    author: nullableString(10_000),
    publishedAt: isoDate.nullable().optional(),
    modifiedAt: isoDate.nullable().optional(),
    links: z.array(z.url().max(4096)).max(50).optional(),
    media: z.array(mediaSchema).max(MAX_MEDIA_ITEMS).optional(),
  }).strict()).max(3).optional(),
  processing: z.object({
    processorVersion: z.number().int().positive(),
    attempts: z.number().int().nonnegative(),
    lastAttemptAt: isoDate.nullable().optional(),
    methods: z.array(z.string().min(1).max(64)).max(10).optional(),
    issues: z.array(z.object({
      stage: z.string().min(1).max(128),
      code: z.string().min(1).max(128),
      message: z.string().min(1).max(2000),
      retryable: z.boolean(),
    }).strict()).max(100),
  }).strict().optional(),
}).strict().superRefine((payload, context) => {
  const allMedia = [
    ...(payload.media ?? []),
    ...(payload.annotationMedia ?? []),
    ...(payload.comments?.items ?? []).flatMap((comment) => comment.media ?? []),
    ...(payload.articles ?? []).flatMap((article) => article.media ?? []),
  ];
  const bytes = allMedia.reduce((total, media) => {
    const transcript = media.transcript;
    return total + Buffer.byteLength(transcript?.text ?? '') + Buffer.byteLength(JSON.stringify(transcript?.segments ?? []));
  }, 0);
  const itemBytes = (payload.transcript?.items ?? []).reduce((total, item) => total + Buffer.byteLength(item.text), 0);
  if (bytes + itemBytes > MAX_TRANSCRIPT_BYTES) context.addIssue({ code: 'custom', message: 'Total transcript text exceeds 1 MiB' });
});

const savedItemObjectSchema = z.object({
  itemType: z.enum(['note', 'link', 'social']),
  platform: z.string().min(1).max(128).nullable().optional(),
  sourceUrl: nullableUrl,
  canonicalUrl: nullableUrl,
  platformItemId: nullableString(),
  processStatus: z.enum(['pending', 'processing', 'complete', 'partial', 'failed']),
  annotation: z.string().max(100_000),
  payload: payloadSchema,
  tags: z.array(z.string().min(1).max(100)).max(100),
  listId: z.string().regex(/^\d+$/),
}).strict();

const createSavedItemObjectSchema = savedItemObjectSchema.extend({
  processStatus: savedItemObjectSchema.shape.processStatus.default('pending'),
  annotation: savedItemObjectSchema.shape.annotation.default(''),
  tags: savedItemObjectSchema.shape.tags.default([]),
  listId: savedItemObjectSchema.shape.listId.default('1'),
});

export const createSavedItemSchema = createSavedItemObjectSchema.superRefine((item, context) => {
  if (item.itemType === 'social' && !item.platform) context.addIssue({ code: 'custom', path: ['platform'], message: 'Social items require a platform' });
  if (item.itemType !== 'note' && !item.sourceUrl) context.addIssue({ code: 'custom', path: ['sourceUrl'], message: 'Link and social items require a source URL' });
  if (item.itemType === 'link') {
    try {
      const url = new URL(item.sourceUrl || '');
      if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) throw new Error();
    } catch { context.addIssue({ code: 'custom', path: ['sourceUrl'], message: 'Links require a public HTTPS URL without credentials or custom ports' }); }
    if (item.platform) context.addIssue({ code: 'custom', path: ['platform'], message: 'Generic links cannot have a platform' });
  }
});

export const patchSavedItemSchema = savedItemObjectSchema.partial().strict().refine((value) => Object.keys(value).length > 0, 'At least one field is required');
export type CreateSavedItem = z.infer<typeof createSavedItemSchema>;
export type CanonicalPayload = z.infer<typeof payloadSchema>;

export function parsePayload(value: unknown): CanonicalPayload {
  if (typeof value === 'object' && value !== null && 'schemaVersion' in value && (value as { schemaVersion?: unknown }).schemaVersion !== 1) {
    throw new ApiError(409, 'UNSUPPORTED_SCHEMA_VERSION', 'Unsupported payload schema version');
  }
  const result = payloadSchema.safeParse(value);
  if (!result.success) throw result.error;
  return result.data;
}

export type SavedItem = CreateSavedItem & { id: string; archived: boolean; archivedAt: string | null; createdAt: string; updatedAt: string };

export function mapSavedItem(row: any): SavedItem {
  return {
    id: String(row.id), itemType: row.item_type, platform: row.platform, sourceUrl: row.source_url,
    canonicalUrl: row.canonical_url, platformItemId: row.platform_item_id, processStatus: row.process_status,
    annotation: row.annotation, payload: row.payload, tags: row.tags, listId: String(row.list_id),
    archived: Boolean(row.archived_at), archivedAt: row.archived_at ? new Date(row.archived_at).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}
