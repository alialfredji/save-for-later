import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Database } from '../db.js';
import { savedItems, idSchema, searchSchema } from '../saved-items/service.js';
import { createFromLink } from '../saved-items/from-link.js';
import { getVideoDownloadStatus, requestVideoDownload } from '../media/video-service.js';

const params = z.object({ id: idSchema });
const mediaParams = z.object({ id: idSchema, mediaId: z.string().min(1).max(256) });

export async function savedItemRoutes(app: FastifyInstance, db: Database) {
  const items = savedItems(db);
  app.get('/saved-items', async (request) => {
    const query = request.query as Record<string, unknown>;
    if (!Object.keys(query).length) return items.listLegacy();
    const archived = query.archived === undefined ? undefined : z.enum(['true', 'false']).parse(query.archived) === 'true';
    const includeArchived = query.includeArchived === undefined ? undefined : z.enum(['true', 'false']).parse(query.includeArchived) === 'true';
    return items.search(searchSchema.parse({ ...query, ...(archived === undefined ? {} : { archived }), ...(includeArchived === undefined ? {} : { includeArchived }) }));
  });
  app.get('/saved-items/:id', async (request) => ({ item: await items.get(params.parse(request.params).id) }));
  app.get('/saved-items/:id/raw-extractions', async (request) => items.rawLegacy(params.parse(request.params).id));
  app.post('/saved-items', async (request, reply) => {
    const result = await items.create(request.body as Record<string, unknown>, request.headers['idempotency-key']);
    return reply.code(result.created ? 201 : 200).send({ item: result.item });
  });
  app.post('/saved-items/from-link', async (request, reply) => {
    const input = z.object({ url: z.url().max(4096), annotation: z.string().max(100_000).optional(), listId: idSchema.optional(),
      tags: z.array(z.string().min(1).max(100)).max(100).optional() }).strict().parse(request.body);
    const result = await createFromLink(db, { ...input, idempotencyKey: z.string().parse(request.headers['idempotency-key']) });
    return reply.code(result.created ? 201 : 200).send({ item: result.item });
  });
  app.patch('/saved-items/:id', async (request) => ({ item: await items.update(params.parse(request.params).id, request.body as Record<string, unknown>) }));
  app.patch('/saved-items/:id/archive', async (request) => ({ item: await items.archive(params.parse(request.params).id, z.object({ archived: z.boolean() }).strict().parse(request.body).archived) }));
  app.post('/saved-items/:id/process/retry', async (request) => ({ item: await items.retry(params.parse(request.params).id) }));
  app.post('/saved-items/:id/media/:mediaId/download', async (request, reply) => {
    const input = mediaParams.parse(request.params);
    const download = await requestVideoDownload(db, input.id, input.mediaId);
    return reply.code(download.status === 'pending' || download.status === 'downloading' ? 202 : 200).send({ download });
  });
  app.get('/saved-items/:id/media/:mediaId/download', async (request) => {
    const input = mediaParams.parse(request.params);
    return { download: await getVideoDownloadStatus(db, input.id, input.mediaId) };
  });
  // The mobile API retains delete; MCP intentionally has no corresponding tool.
  app.delete('/saved-items/:id', async (request, reply) => {
    await items.remove(params.parse(request.params).id);
    return reply.code(204).send();
  });
}
