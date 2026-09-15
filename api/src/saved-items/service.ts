import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import type { Database } from '../db.js';
import { ApiError } from '../errors.js';
import { createSavedItemSchema, mapSavedItem, parsePayload, patchSavedItemSchema } from '../contracts/saved-item.js';
import { rawExtractionSchema, type RawExtraction } from '../contracts/raw-extraction.js';
import { enqueueMediaJobs } from '../media/worker.js';

export const idSchema = z.string().regex(/^\d+$/);
const columns = ['item_type', 'platform', 'source_url', 'canonical_url', 'platform_item_id', 'process_status', 'annotation', 'payload', 'tags', 'list_id'] as const;
const date = z.iso.datetime({ offset: true });
export const searchSchema = z.object({
  query: z.string().max(500).optional(), id: idSchema.optional(), tag: z.string().max(100).optional(),
  tags: z.array(z.string().max(100)).max(20).optional(), platform: z.string().max(128).optional(),
  tagIds: z.preprocess(value => typeof value === 'string' ? value.split(',').filter(Boolean) : value, z.array(idSchema).max(20)).optional(),
  listId: idSchema.optional(), includeArchived: z.boolean().default(false),
  itemType: z.enum(['note', 'link', 'social']).optional(),
  processStatus: z.enum(['pending', 'processing', 'complete', 'partial', 'failed']).optional(),
  archived: z.boolean().default(false), sourceUrl: z.url().max(4096).optional(),
  from: date.optional(), to: date.optional(), limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(256).optional(),
}).strict();
export type Search = z.input<typeof searchSchema>;

function valuesOf(item: z.infer<typeof createSavedItemSchema>) {
  return [item.itemType, item.platform ?? null, item.sourceUrl ?? null, item.canonicalUrl ?? null,
    item.platformItemId ?? null, item.processStatus, item.annotation, JSON.stringify(item.payload), item.tags, item.listId];
}

async function insertRaw(client: PoolClient, id: string, raw: RawExtraction | undefined, platform: string | null | undefined) {
  if (!raw) return;
  if (platform !== raw.platform) throw new ApiError(400, 'RAW_PLATFORM_MISMATCH', 'Raw extraction platform must match the saved item');
  await client.query(
    `INSERT INTO raw_extractions (saved_item_id, capture_id, platform, source_url, extractor, data, captured_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (saved_item_id, capture_id) DO NOTHING`,
    [id, raw.captureId, raw.platform, raw.sourceUrl, JSON.stringify(raw.extractor), JSON.stringify(raw.data), raw.capturedAt],
  );
}

export function savedItems(db: Database) {
  return {
    async search(input: Search) {
      const args = searchSchema.parse(input);
      const where: string[] = [];
      const values: unknown[] = [];
      const add = (expression: string, value: unknown) => { values.push(value); where.push(expression.replace('?', `$${values.length}`)); };
      if (args.id) add('id = ?::bigint', args.id);
      if (args.query) add("(annotation ILIKE '%' || ? || '%' OR payload #>> '{content,text}' ILIKE '%' || $" + (values.length + 1) + " || '%')", args.query);
      if (args.tag) add('? = ANY(tags)', args.tag);
      if (args.tags?.length) add('tags @> ?::text[]', args.tags);
      if (args.tagIds?.length) add('EXISTS (SELECT 1 FROM saved_item_tags sit WHERE sit.saved_item_id = saved_items.id AND sit.tag_id = ANY(?::bigint[]))', args.tagIds);
      if (args.listId) add('list_id = ?::bigint', args.listId);
      if (args.platform) add('platform = ?', args.platform);
      if (args.itemType) add('item_type = ?', args.itemType);
      if (args.processStatus) add('process_status = ?', args.processStatus);
      if (!args.listId && !args.includeArchived) where.push(args.archived ? 'archived_at IS NOT NULL' : 'archived_at IS NULL');
      if (args.sourceUrl) add('source_url = ?', args.sourceUrl);
      if (args.from) add('created_at >= ?::timestamptz', args.from);
      if (args.to) add('created_at <= ?::timestamptz', args.to);
      if (args.cursor) {
        let decoded: unknown;
        try { decoded = JSON.parse(Buffer.from(args.cursor, 'base64url').toString('utf8')); } catch { throw new ApiError(400, 'INVALID_CURSOR', 'Invalid search cursor'); }
        const cursor = z.tuple([date, idSchema]).safeParse(decoded);
        if (!cursor.success) throw new ApiError(400, 'INVALID_CURSOR', 'Invalid search cursor');
        values.push(cursor.data[0], cursor.data[1]);
        where.push(`(created_at, id) < ($${values.length - 1}::timestamptz, $${values.length}::bigint)`);
      }
      values.push(args.limit + 1);
      const result = await db.query(`SELECT * FROM saved_items WHERE ${where.join(' AND ') || 'TRUE'} ORDER BY created_at DESC, id DESC LIMIT $${values.length}`, values);
      const rows = result.rows.slice(0, args.limit);
      const last = rows.at(-1);
      return { items: rows.map(mapSavedItem), nextCursor: result.rows.length > args.limit && last
        ? Buffer.from(JSON.stringify([new Date(last.created_at).toISOString(), String(last.id)])).toString('base64url') : null };
    },
    async listLegacy() {
      const result = await db.query('SELECT * FROM saved_items ORDER BY created_at DESC, id DESC');
      return { items: result.rows.map(mapSavedItem) };
    },
    async get(id: string) {
      const result = await db.query('SELECT * FROM saved_items WHERE id = $1', [idSchema.parse(id)]);
      if (!result.rows[0]) throw new ApiError(404, 'NOT_FOUND', 'Saved item not found');
      return mapSavedItem(result.rows[0]);
    },
    async rawLegacy(id: string) {
      const result = await db.query(
        `SELECT capture_id, platform, source_url, extractor, data, captured_at, created_at
         FROM raw_extractions WHERE saved_item_id = $1 ORDER BY created_at DESC, id DESC`, [idSchema.parse(id)],
      );
      return { extractions: result.rows.map(row => ({ captureId: row.capture_id, platform: row.platform,
        sourceUrl: row.source_url, extractor: row.extractor, data: row.data, capturedAt: row.captured_at,
        createdAt: row.created_at })) };
    },
    async raw(id: string, captureId?: string) {
      const result = await db.query(
        `SELECT capture_id, platform, source_url, extractor, data, captured_at, created_at
         FROM raw_extractions WHERE saved_item_id = $1 AND ($2::text IS NULL OR capture_id = $2)
         ORDER BY created_at DESC, id DESC LIMIT 21`, [idSchema.parse(id), captureId ?? null],
      );
      return { extractions: result.rows.slice(0, 20).map(row => ({ captureId: row.capture_id, platform: row.platform,
        sourceUrl: row.source_url, extractor: row.extractor, data: row.data, capturedAt: row.captured_at,
        createdAt: row.created_at })), truncated: result.rows.length > 20 };
    },
    async create(body: Record<string, unknown>, key: unknown) {
      const validKey = z.string().min(1).max(200).regex(/^[\x21-\x7E]+$/).parse(key);
      const raw = body.rawExtraction === undefined ? undefined : rawExtractionSchema.parse(body.rawExtraction);
      const itemBody = { ...body };
      delete itemBody.rawExtraction;
      const item = createSavedItemSchema.parse({ ...itemBody, payload: parsePayload(body.payload) });
      const hash = createHash('sha256').update(JSON.stringify(raw ? { item, raw } : item)).digest('hex');
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [validKey]);
        const previous = await client.query('SELECT i.request_hash, s.* FROM idempotency_keys i JOIN saved_items s ON s.id = i.saved_item_id WHERE i.key = $1', [validKey]);
        if (previous.rows[0]) {
          if (previous.rows[0].request_hash !== hash) throw new ApiError(409, 'IDEMPOTENCY_KEY_REUSED', 'Idempotency key was already used for a different request');
          await client.query('COMMIT');
          return { item: mapSavedItem(previous.rows[0]), created: false };
        }
        const inserted = await client.query(`INSERT INTO saved_items (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`, valuesOf(item));
        const row = inserted.rows[0]!;
        await insertRaw(client, String(row.id), raw, item.platform);
        await client.query('INSERT INTO idempotency_keys (key, request_hash, saved_item_id) VALUES ($1,$2,$3)', [validKey, hash, row.id]);
        await enqueueMediaJobs(client, String(row.id), item.payload);
        await client.query('COMMIT');
        return { item: mapSavedItem(row), created: true };
      } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
    },
    async update(id: string, body: Record<string, unknown>) {
      idSchema.parse(id);
      const raw = body.rawExtraction === undefined ? undefined : rawExtractionSchema.parse(body.rawExtraction);
      const patchBody = { ...body };
      delete patchBody.rawExtraction;
      const patch = patchSavedItemSchema.parse(patchBody.payload === undefined ? patchBody : { ...patchBody, payload: parsePayload(patchBody.payload) });
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        const currentResult = await client.query('SELECT * FROM saved_items WHERE id = $1 FOR UPDATE', [id]);
        if (!currentResult.rows[0]) throw new ApiError(404, 'SAVED_ITEM_NOT_FOUND', 'Saved item not found');
        const current = mapSavedItem(currentResult.rows[0]);
        const payload = patch.payload ? parsePayload({ ...current.payload, ...patch.payload }) : current.payload;
        const merged = createSavedItemSchema.parse({ itemType: current.itemType, platform: current.platform,
          sourceUrl: current.sourceUrl, canonicalUrl: current.canonicalUrl, platformItemId: current.platformItemId,
          processStatus: current.processStatus, annotation: current.annotation, tags: current.tags, listId: current.listId, ...patch, payload });
        const updated = await client.query(`UPDATE saved_items SET ${columns.map((c, i) => `${c} = $${i + 1}`).join(', ')}, updated_at = now() WHERE id = $${columns.length + 1} RETURNING *`, [...valuesOf(merged), id]);
        await insertRaw(client, id, raw, merged.platform);
        await enqueueMediaJobs(client, id, merged.payload);
        await client.query('COMMIT');
        return mapSavedItem(updated.rows[0]);
      } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
    },
    async archive(id: string, archived: boolean) {
      const result = await db.query('UPDATE saved_items SET list_id = $2, updated_at = now() WHERE id = $1 RETURNING *', [idSchema.parse(id), archived ? 4 : 1]);
      if (!result.rows[0]) throw new ApiError(404, 'NOT_FOUND', 'Saved item not found');
      return mapSavedItem(result.rows[0]);
    },
    async retry(id: string) {
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        const result = await client.query(`UPDATE saved_items SET process_status = 'pending',
          payload = CASE WHEN item_type = 'link' THEN jsonb_set(payload, '{processing}',
            jsonb_build_object('processorVersion', 1, 'attempts', 0, 'issues', '[]'::jsonb), true)
            ELSE jsonb_set(payload, '{processing,attempts}', to_jsonb(COALESCE((payload #>> '{processing,attempts}')::int, 0) + 1), true) END,
          updated_at = now() WHERE id = $1 AND (process_status IN ('partial', 'failed') OR
            (item_type IN ('social', 'link') AND process_status = 'complete')) RETURNING *`, [idSchema.parse(id)]);
        if (!result.rows[0]) {
          const exists = await client.query('SELECT 1 FROM saved_items WHERE id = $1', [id]);
          throw new ApiError(exists.rows[0] ? 409 : 404, exists.rows[0] ? 'INVALID_STATE_TRANSITION' : 'SAVED_ITEM_NOT_FOUND', exists.rows[0] ? 'Only failed or partial items, or completed social and link items, can be refreshed' : 'Saved item not found');
        }
        await client.query("UPDATE media_download_jobs SET status = 'pending', attempts = 0, last_error = null, next_attempt_at = now(), updated_at = now() WHERE saved_item_id = $1 AND status = 'failed'", [id]);
        await enqueueMediaJobs(client, id, result.rows[0].payload);
        await client.query('COMMIT');
        return mapSavedItem(result.rows[0]);
      } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
    },
    async remove(id: string) {
      const result = await db.query('DELETE FROM saved_items WHERE id = $1 RETURNING id', [idSchema.parse(id)]);
      if (!result.rowCount) throw new ApiError(404, 'SAVED_ITEM_NOT_FOUND', 'Saved item not found');
    },
  };
}
