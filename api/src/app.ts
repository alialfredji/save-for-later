import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import cors from '@fastify/cors';
import type { Config } from './config.js';
import type { Database } from './db.js';
import { createAuthHook } from './auth.js';
import { installErrorHandler } from './errors.js';
import { healthRoutes } from './routes/health.js';
import { savedItemRoutes } from './routes/saved-items.js';
import { collectionRoutes } from './routes/collections.js';
import { transcriptionRoutes } from './routes/transcriptions.js';
import { fileRoutes } from './routes/files.js';
import { redditCaptureRoutes } from './routes/reddit-capture.js';
import { publicFetchRoutes } from './routes/public-fetch.js';
import { mcpRoutes } from './mcp.js';

export type AppOptions = { config: Config; db: Database; logger?: boolean; fetcher?: typeof fetch };

export async function buildApp({ config, db, logger = true, fetcher }: AppOptions) {
  const app = Fastify({
    logger: logger ? { redact: ['req.headers.authorization', 'headers.authorization'] } : false,
    bodyLimit: 2 * 1024 * 1024,
    requestTimeout: 70_000,
  });
  installErrorHandler(app);
  await app.register(cors, {
    origin: config.webOrigin || [/^http:\/\/(localhost|127\.0\.0\.1):\d+$/, /^https:\/\/tunnel-\d+\.alfredji\.com$/],
    methods: ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'],
  });
  await app.register(rateLimit, { global: true, max: 120, timeWindow: '1 minute' });
  await app.register(multipart, { limits: { files: 1, fileSize: 25 * 1024 * 1024, fields: 0 } });
  await app.register(healthRoutes);
  if (config.mcpDevToken || config.mcpOAuth) await mcpRoutes(app, db, config);
  await app.register(async (v1) => {
    v1.addHook('onRequest', createAuthHook(config.apiToken));
    await savedItemRoutes(v1, db);
    await collectionRoutes(v1, db);
    await transcriptionRoutes(v1, config.groqApiKey, fetcher);
    await redditCaptureRoutes(v1, fetcher);
    await publicFetchRoutes(v1, fetcher);
    await fileRoutes(v1, config.mediaRoot, config.maxImageBytes);
  }, { prefix: '/v1' });
  return app;
}
