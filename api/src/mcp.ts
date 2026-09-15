import { randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z, ZodError } from 'zod';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { Config } from './config.js';
import type { Database } from './db.js';
import { ApiError, sendError } from './errors.js';
import { savedItems, idSchema, searchSchema } from './saved-items/service.js';
import { createFromLink } from './saved-items/from-link.js';
import { DownloadError, storeImage } from './media/download.js';
import { cropFullImage, type CropImageType } from './media/crop.js';

const imagePath = /^sha256\/[a-f0-9]{2}\/[a-f0-9]{64}\.(jpg|png|webp|gif|avif)$/;
const imageMimeTypes = {
  jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif',
} as const;
const tagsSchema = z.array(z.string()).max(100).optional();

function normalizeTags(input: string[] | undefined) {
  const found = new Set<string>();
  return (input ?? []).map(tag => tag.replace(/^#+/, '').trim().replace(/\s+/g, ' ')).filter(tag => {
    if (!tag || tag.length > 100) throw new ApiError(400, 'VALIDATION_ERROR', 'Tags must contain 1–100 characters');
    const key = tag.toLowerCase();
    if (found.has(key)) return false;
    found.add(key);
    return true;
  });
}

async function resolveImage(path: string, root: string) {
  if (!imagePath.test(path)) throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid uploaded image reference');
  const actualRoot = await realpath(root);
  const actual = await realpath(join(root, path)).catch(() => { throw new ApiError(400, 'VALIDATION_ERROR', 'Uploaded image was not found'); });
  const inside = relative(actualRoot, actual);
  if (!inside || inside === '..' || inside.startsWith(`..${sep}`) || !(await stat(actual)).isFile()) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid uploaded image reference');
  }
  return actual;
}

async function validateImage(path: string, root: string) {
  await resolveImage(path, root);
}

function noteImagePaths(value: unknown, paths = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const entry of value) noteImagePaths(entry, paths);
    return paths;
  }
  if (!value || typeof value !== 'object') return paths;
  for (const [key, entry] of Object.entries(value)) {
    if ((key === 'storagePath' || key === 'thumbnailStoragePath') && typeof entry === 'string' && imagePath.test(entry)) {
      paths.add(entry);
    } else {
      noteImagePaths(entry, paths);
    }
  }
  return paths;
}

function imageMimeType(path: string) {
  const extension = path.slice(path.lastIndexOf('.') + 1) as keyof typeof imageMimeTypes;
  return imageMimeTypes[extension];
}

function result(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value) }] };
}

function imageResult(data: Buffer, mimeType: CropImageType | 'image/gif' | 'image/avif') {
  return { content: [{ type: 'image' as const, data: data.toString('base64'), mimeType }] };
}

function asToolError(error: unknown) {
  const code = error instanceof ApiError ? error.code : error instanceof ZodError ? 'VALIDATION_ERROR' : 'PROCESSING_FAILED';
  const message = error instanceof ApiError || error instanceof ZodError ? error.message : 'Operation failed';
  return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify({ error: { code, message } }) }] };
}

function redactRaw(value: unknown, depth = 0): unknown {
  if (depth > 20) return '[truncated]';
  if (typeof value === 'string' && /^https?:\/\//.test(value)) {
    try {
      const url = new URL(value);
      for (const key of url.searchParams.keys()) {
        if (/token|key|secret|signature|credential|auth|session|password/i.test(key)) url.searchParams.set(key, '[redacted]');
      }
      return url.toString();
    } catch { return value; }
  }
  if (Array.isArray(value)) return value.map(item => redactRaw(item, depth + 1));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key,
    /authorization|cookie|token|secret|api.?key|password|headers|credential|signature/i.test(key)
      ? '[redacted]' : redactRaw(entry, depth + 1)]));
  return value;
}

function registerTools(server: McpServer, db: Database, config: Config, log: FastifyBaseLogger, scopes: Set<string>) {
  const items = savedItems(db);
  const tool = <T extends z.ZodRawShape>(name: string, description: string, schema: T, readonly: boolean,
    handler: (args: z.infer<z.ZodObject<T>>) => Promise<unknown>) => {
    server.registerTool<z.ZodRawShape, z.ZodObject<T>>(name, { description, inputSchema: z.object(schema),
      ...(config.mcpOAuth ? { _meta: { securitySchemes: [{ type: 'oauth2', scopes: [readonly ? 'notes:read' : 'notes:write'] }] } } : {}),
      annotations: { readOnlyHint: readonly, destructiveHint: false, idempotentHint: readonly } },
    async (args) => {
      const start = Date.now();
      try {
        if (!scopes.has(readonly ? 'notes:read' : 'notes:write')) throw new ApiError(403, 'INSUFFICIENT_SCOPE', 'This tool requires additional permissions');
        const value = await handler(z.object(schema).parse(args));
        log.info({ tool: name, durationMs: Date.now() - start, resultCode: 'OK' }, 'MCP tool');
        return result(value);
      } catch (error) {
        log.info({ tool: name, durationMs: Date.now() - start,
          resultCode: error instanceof ApiError ? error.code : error instanceof ZodError ? 'VALIDATION_ERROR' : 'PROCESSING_FAILED' }, 'MCP tool');
        return asToolError(error);
      }
    });
  };

  server.registerTool('crop_image', {
    description: 'Crop an image to its complete bounds and return the resulting image without saving it.',
    inputSchema: z.object({
      data: z.string().max(1_500_000).describe('Base64-encoded image data'),
      mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
    }),
    ...(config.mcpOAuth ? { _meta: { securitySchemes: [{ type: 'oauth2' as const, scopes: ['notes:write'] }] } } : {}),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }, async (args) => {
    const start = Date.now();
    try {
      if (!scopes.has('notes:write')) throw new ApiError(403, 'INSUFFICIENT_SCOPE', 'This tool requires additional permissions');
      const { data, mimeType } = z.object({
        data: z.string().max(1_500_000),
        mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
      }).parse(args);
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(data) || data.length % 4 === 1) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid base64 image');
      }
      const input = Buffer.from(data, 'base64');
      if (!input.length || input.length > Math.min(config.maxImageBytes, 1_000_000)) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Image must be at most 1 MB');
      }
      let output: Buffer;
      try { output = await cropFullImage(input, mimeType); }
      catch { throw new ApiError(400, 'VALIDATION_ERROR', 'Unsupported or invalid image'); }
      log.info({ tool: 'crop_image', durationMs: Date.now() - start, resultCode: 'OK' }, 'MCP tool');
      return imageResult(output, mimeType);
    } catch (error) {
      log.info({ tool: 'crop_image', durationMs: Date.now() - start,
        resultCode: error instanceof ApiError ? error.code : error instanceof ZodError ? 'VALIDATION_ERROR' : 'PROCESSING_FAILED' }, 'MCP tool');
      return asToolError(error);
    }
  });

  tool('list_note_lists', 'List the available destinations for create_note, including their stable IDs.', {}, true,
    async () => {
      const lists = await db.query(`
        SELECT l.id, l.name, l.system_key, count(s.id)::int AS item_count
        FROM lists l LEFT JOIN saved_items s ON s.list_id = l.id
        GROUP BY l.id ORDER BY l.id`);
      return { lists: lists.rows.map(row => ({ id: String(row.id), name: row.name,
        systemKey: row.system_key, itemCount: row.item_count })) };
    });
  tool('search_notes', 'Search saved notes and links. Exact tags are case-sensitive; use nextCursor to fetch the next page.',
    searchSchema.shape, true, async args => {
      const page = await items.search(args);
      return { items: page.items.map(item => ({ id: item.id, itemType: item.itemType, platform: item.platform,
        annotation: item.annotation.slice(0, 300), tags: item.tags, processStatus: item.processStatus,
        sourceUrl: item.sourceUrl, archived: item.archived, createdAt: item.createdAt })), nextCursor: page.nextCursor };
    });
  tool('get_note', 'Read one complete saved item by stable ID.', { id: idSchema }, true,
    async ({ id }) => ({ item: await items.get(id) }));
  server.registerTool('get_note_image', {
    description: 'Fetch one stored image referenced by a saved item. Call get_note first to find its image storagePath.',
    inputSchema: z.object({ id: idSchema, path: z.string().max(1024) }),
    ...(config.mcpOAuth ? { _meta: { securitySchemes: [{ type: 'oauth2' as const, scopes: ['notes:read'] }] } } : {}),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  }, async (args) => {
    const start = Date.now();
    try {
      if (!scopes.has('notes:read')) throw new ApiError(403, 'INSUFFICIENT_SCOPE', 'This tool requires additional permissions');
      const { id, path } = z.object({ id: idSchema, path: z.string().max(1024) }).parse(args);
      const item = await items.get(id);
      if (!noteImagePaths(item.payload).has(path)) throw new ApiError(404, 'NOT_FOUND', 'Image is not attached to this saved item');
      const data = await readFile(await resolveImage(path, config.mediaRoot));
      if (data.length > config.maxImageBytes) throw new ApiError(400, 'VALIDATION_ERROR', 'Image exceeds the configured size limit');
      log.info({ tool: 'get_note_image', durationMs: Date.now() - start, resultCode: 'OK' }, 'MCP tool');
      return imageResult(data, imageMimeType(path));
    } catch (error) {
      log.info({ tool: 'get_note_image', durationMs: Date.now() - start,
        resultCode: error instanceof ApiError ? error.code : error instanceof ZodError ? 'VALIDATION_ERROR' : 'PROCESSING_FAILED' }, 'MCP tool');
      return asToolError(error);
    }
  });
  tool('get_raw_extractions', 'Read bounded source capture data for one saved item.',
    { id: idSchema, captureId: z.string().max(200).optional() }, true, async ({ id, captureId }) => {
      await items.get(id);
      const raw = await items.raw(id, captureId);
      const json = JSON.stringify(raw);
      if (Buffer.byteLength(json) > 512_000) return { extractions: [], truncated: true, totalBytes: Buffer.byteLength(json), message: 'Raw extraction exceeds 500 KiB; select a captureId' };
      return redactRaw(raw);
    });
  tool('upload_note_image', 'Upload a bounded base64 image and use its storagePath in create_note.',
    { base64: z.string().max(1_500_000), contentType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']) }, false,
    async ({ base64, contentType }) => {
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64) || base64.length % 4 === 1) throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid base64 image');
      const data = Buffer.from(base64, 'base64');
      if (!data.length || data.length > Math.min(config.maxImageBytes, 1_000_000)) throw new ApiError(400, 'VALIDATION_ERROR', 'Image must be at most 1 MB');
      try { return { image: await storeImage(data, contentType, config.mediaRoot) }; }
      catch (error) { if (error instanceof DownloadError) throw new ApiError(400, error.code, error.message); throw error; }
    });
  tool('create_note', 'Save text, uploaded images, or both as a note. Tags and a destination from list_note_lists are optional.',
    { text: z.string().max(100_000).optional(), images: z.array(z.string()).max(10).optional(),
      tags: tagsSchema, listId: idSchema.optional().describe('Stable list ID from list_note_lists; defaults to Inbox') }, false,
    async ({ text, images, tags, listId }) => {
      if (!text?.trim() && !images?.length) throw new ApiError(400, 'VALIDATION_ERROR', 'Text or an image is required');
      await Promise.all((images ?? []).map(path => validateImage(path, config.mediaRoot)));
      const media = (images ?? []).map((path, position) => ({ id: randomUUID(), type: 'image', storagePath: path, position }));
      const saved = await items.create({ itemType: 'note', annotation: text ?? '', tags: normalizeTags(tags),
        processStatus: 'complete', payload: { schemaVersion: 1, media }, ...(listId === undefined ? {} : { listId }) }, randomUUID());
      return { id: saved.item.id, processStatus: saved.item.processStatus, tags: saved.item.tags,
        listId: saved.item.listId };
    });
  tool('create_note_from_link', 'Save an HTTPS link as a social item when supported, or a generic link. Extraction runs in the background.',
    { url: z.url().max(4096), annotation: z.string().max(100_000).optional(), tags: tagsSchema }, false,
    async ({ url, annotation, tags }) => {
      const saved = await createFromLink(db, { url, annotation, tags: normalizeTags(tags), idempotencyKey: randomUUID() });
      return { id: saved.item.id, itemType: saved.item.itemType, platform: saved.item.platform,
        processStatus: saved.item.processStatus, extractionAvailable: true };
    });
  tool('update_note', 'Replace the annotation and/or tags on one saved item.',
    { id: idSchema, annotation: z.string().max(100_000).optional(), tags: tagsSchema }, false,
    async ({ id, annotation, tags }) => {
      if (annotation === undefined && tags === undefined) throw new ApiError(400, 'VALIDATION_ERROR', 'At least one editable field is required');
      return { item: await items.update(id, { ...(annotation === undefined ? {} : { annotation }), ...(tags === undefined ? {} : { tags: normalizeTags(tags) }) }) };
    });
  tool('set_note_archived', 'Archive or restore a saved item.', { id: idSchema, archived: z.boolean() }, false,
    async ({ id, archived }) => ({ item: await items.archive(id, archived) }));
  tool('retry_note_processing', 'Retry a failed or partial item, or refresh a completed social or link item.', { id: idSchema }, false,
    async ({ id }) => ({ item: await items.retry(id) }));
}

export async function mcpRoutes(app: FastifyInstance, db: Database, config: Config) {
  const expected = config.mcpDevToken ? Buffer.from(config.mcpDevToken) : null;
  const jwks = config.mcpOAuth ? createRemoteJWKSet(new URL(config.mcpOAuth.jwksUri)) : null;
  const permissions = new WeakMap<object, Set<string>>();
  if (config.mcpOAuth) {
    app.get('/.well-known/oauth-protected-resource', async () => ({
      resource: config.mcpOAuth!.resource, authorization_servers: [config.mcpOAuth!.issuer],
      scopes_supported: ['notes:read', 'notes:write'],
    }));
    app.get('/.well-known/oauth-protected-resource/mcp', async () => ({
      resource: config.mcpOAuth!.resource, authorization_servers: [config.mcpOAuth!.issuer],
      scopes_supported: ['notes:read', 'notes:write'],
    }));
  }
  app.addHook('onRequest', async (request, reply) => {
    if (request.url.split('?')[0] !== '/mcp') return;
    const address = request.socket.remoteAddress;
    const loopback = address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
    const token = request.headers.authorization?.startsWith('Bearer ') ? Buffer.from(request.headers.authorization.slice(7)) : Buffer.alloc(0);
    if (loopback && expected && token.length === expected.length && timingSafeEqual(token, expected)) {
      permissions.set(request.raw, new Set(['notes:read', 'notes:write']));
      return;
    }
    if (jwks && config.mcpOAuth) {
      try {
        const { payload } = await jwtVerify(token.toString(), jwks, {
          issuer: config.mcpOAuth.issuer, audience: config.mcpOAuth.resource,
          requiredClaims: ['sub', 'scope', 'exp'],
        });
        if (payload.sub !== config.mcpOAuth.ownerSub) throw new Error('Unknown caller');
        permissions.set(request.raw, new Set(typeof payload.scope === 'string' ? payload.scope.split(' ') : []));
        return;
      } catch { /* Send a discovery challenge below. */ }
      reply.header('WWW-Authenticate', `Bearer resource_metadata="${new URL('/.well-known/oauth-protected-resource', config.mcpOAuth.resource)}"`);
    }
    const status = config.mcpOAuth || loopback ? 401 : 403;
    return sendError(reply, status, status === 401 ? 'UNAUTHORIZED' : 'LOCAL_ONLY', 'A valid MCP access token is required');
  });
  app.post('/mcp', async (request, reply) => {
    reply.hijack();
    const server = new McpServer({ name: 'save-for-later', version: '0.1.0' });
    registerTools(server, db, config, app.log, permissions.get(request.raw) ?? new Set());
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    try {
      await server.connect(transport);
      await transport.handleRequest(request.raw, reply.raw, request.body);
    } catch (error) {
      request.log.error({ err: error }, 'MCP transport failed');
      if (!reply.raw.headersSent) { reply.raw.statusCode = 500; reply.raw.end(); }
    } finally { await server.close(); }
  });
  app.get('/mcp', async (_request, reply) => reply.code(405).send());
  app.delete('/mcp', async (_request, reply) => reply.code(405).send());
}
