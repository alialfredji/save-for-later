import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Database } from '../db.js';
import { ApiError } from '../errors.js';
import { createSavedItemSchema, mapSavedItem, parsePayload, patchSavedItemSchema } from '../contracts/saved-item.js';
import { enqueueMediaJobs } from '../media/worker.js';
import { rawExtractionSchema, type RawExtraction } from '../contracts/raw-extraction.js';
import type { PoolClient } from 'pg';

const idParams = z.object({ id: z.string().regex(/^\d+$/) });
const columns = ['item_type', 'platform', 'source_url', 'canonical_url', 'platform_item_id', 'process_status', 'annotation', 'payload', 'tags'] as const;

function valuesOf(item: ReturnType<typeof createSavedItemSchema.parse>) {
  return [item.itemType, item.platform ?? null, item.sourceUrl ?? null, item.canonicalUrl ?? null,
    item.platformItemId ?? null, item.processStatus, item.annotation, JSON.stringify(item.payload), item.tags];
}

async function insertRawExtraction(client: PoolClient, savedItemId: string, raw: RawExtraction | undefined, platform: string | null | undefined) {
  if (!raw) return;
  if (platform !== raw.platform) throw new ApiError(400, 'RAW_PLATFORM_MISMATCH', 'Raw extraction platform must match the saved item');
  await client.query(
    `INSERT INTO raw_extractions (saved_item_id, capture_id, platform, source_url, extractor, data, captured_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (saved_item_id, capture_id) DO NOTHING`,
    [savedItemId, raw.captureId, raw.platform, raw.sourceUrl, JSON.stringify(raw.extractor), JSON.stringify(raw.data), raw.capturedAt],
  );
}

export async function savedItemRoutes(app: FastifyInstance, db: Database) {
  app.get('/saved-items', async () => {
    const result = await db.query('SELECT * FROM saved_items ORDER BY created_at DESC, id DESC');
    return { items: result.rows.map(mapSavedItem) };
  });

  app.get('/saved-items/:id/raw-extractions', async (request) => {
    const { id } = idParams.parse(request.params);
    const result = await db.query(
      `SELECT capture_id, platform, source_url, extractor, data, captured_at, created_at
       FROM raw_extractions WHERE saved_item_id = $1 ORDER BY created_at DESC, id DESC`, [id],
    );
    return { extractions: result.rows.map((row) => ({
      captureId: row.capture_id, platform: row.platform, sourceUrl: row.source_url,
      extractor: row.extractor, data: row.data, capturedAt: row.captured_at,
      createdAt: row.created_at,
    })) };
  });

  app.post('/saved-items', async (request, reply) => {
    const key = z.string().min(1).max(200).regex(/^[\x21-\x7E]+$/).parse(request.headers['idempotency-key']);
    const body = request.body as Record<string, unknown>;
    const raw = body?.rawExtraction === undefined ? undefined : rawExtractionSchema.parse(body.rawExtraction);
    const payload = parsePayload(body?.payload);
    const itemBody = { ...body };
    delete itemBody.rawExtraction;
    const item = createSavedItemSchema.parse({ ...itemBody, payload });
    const requestHash = createHash('sha256').update(JSON.stringify(raw ? { item, raw } : item)).digest('hex');
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);
      const previous = await client.query('SELECT i.request_hash, s.* FROM idempotency_keys i JOIN saved_items s ON s.id = i.saved_item_id WHERE i.key = $1', [key]);
      if (previous.rows[0]) {
        if (previous.rows[0].request_hash !== requestHash) throw new ApiError(409, 'IDEMPOTENCY_KEY_REUSED', 'Idempotency key was already used for a different request');
        await client.query('COMMIT');
        return reply.code(200).send({ item: mapSavedItem(previous.rows[0]) });
      }
      const inserted = await client.query(
        `INSERT INTO saved_items (${columns.join(', ')}) VALUES (${columns.map((_, index) => `$${index + 1}`).join(', ')}) RETURNING *`, valuesOf(item),
      );
      const row = inserted.rows[0]!;
      await insertRawExtraction(client, String(row.id), raw, item.platform);
      await client.query('INSERT INTO idempotency_keys (key, request_hash, saved_item_id) VALUES ($1, $2, $3)', [key, requestHash, row.id]);
      await enqueueMediaJobs(client, String(row.id), item.payload);
      await client.query('COMMIT');
      return reply.code(201).send({ item: mapSavedItem(row) });
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  });

  app.patch('/saved-items/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    const body = request.body as Record<string, unknown>;
    const raw = body?.rawExtraction === undefined ? undefined : rawExtractionSchema.parse(body.rawExtraction);
    const patchBody = { ...body };
    delete patchBody.rawExtraction;
    const patch = patchSavedItemSchema.parse(patchBody?.payload === undefined ? patchBody : { ...patchBody, payload: parsePayload(patchBody.payload) });
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const currentResult = await client.query('SELECT * FROM saved_items WHERE id = $1 FOR UPDATE', [id]);
      if (!currentResult.rows[0]) throw new ApiError(404, 'SAVED_ITEM_NOT_FOUND', 'Saved item not found');
      const current = mapSavedItem(currentResult.rows[0]);
      const mergedPayload = patch.payload ? parsePayload({ ...current.payload, ...patch.payload }) : current.payload;
      const merged = createSavedItemSchema.parse({
        itemType: current.itemType, platform: current.platform, sourceUrl: current.sourceUrl,
        canonicalUrl: current.canonicalUrl, platformItemId: current.platformItemId,
        processStatus: current.processStatus, annotation: current.annotation, tags: current.tags,
        ...patch, payload: mergedPayload,
      });
      const updated = await client.query(
        `UPDATE saved_items SET ${columns.map((column, index) => `${column} = $${index + 1}`).join(', ')}, updated_at = now()
         WHERE id = $10 RETURNING *`, [...valuesOf(merged), id],
      );
      await insertRawExtraction(client, id, raw, merged.platform);
      await enqueueMediaJobs(client, id, merged.payload);
      await client.query('COMMIT');
      return { item: mapSavedItem(updated.rows[0]) };
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  });

  app.delete('/saved-items/:id', async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const result = await db.query('DELETE FROM saved_items WHERE id = $1 RETURNING id', [id]);
    if (!result.rowCount) throw new ApiError(404, 'SAVED_ITEM_NOT_FOUND', 'Saved item not found');
    return reply.code(204).send();
  });

  app.post('/saved-items/:id/process/retry', async (request) => {
    const { id } = idParams.parse(request.params);
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const updated = await client.query(
        `UPDATE saved_items SET process_status = 'pending',
         payload = CASE WHEN item_type = 'link' THEN jsonb_set(payload, '{processing}',
           jsonb_build_object('processorVersion', 1, 'attempts', 0, 'issues', '[]'::jsonb), true)
           ELSE jsonb_set(payload, '{processing,attempts}', to_jsonb(COALESCE((payload #>> '{processing,attempts}')::int, 0) + 1), true) END,
         updated_at = now() WHERE id = $1 AND process_status IN ('partial', 'failed') RETURNING *`, [id],
      );
      if (!updated.rows[0]) {
        const exists = await client.query('SELECT process_status FROM saved_items WHERE id = $1', [id]);
        if (!exists.rows[0]) throw new ApiError(404, 'SAVED_ITEM_NOT_FOUND', 'Saved item not found');
        throw new ApiError(409, 'INVALID_STATE_TRANSITION', 'Only failed or partial items can be retried');
      }
      await client.query("UPDATE media_download_jobs SET status = 'pending', attempts = 0, last_error = null, next_attempt_at = now(), updated_at = now() WHERE saved_item_id = $1 AND status = 'failed'", [id]);
      await enqueueMediaJobs(client, id, updated.rows[0].payload);
      await client.query('COMMIT');
      return { item: mapSavedItem(updated.rows[0]) };
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  });
}
