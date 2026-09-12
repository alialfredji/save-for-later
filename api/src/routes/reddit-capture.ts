import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { createRedditClient, type RedditConfig } from '../capture/reddit/client.js';
import { ApiError } from '../errors.js';

export async function redditCaptureRoutes(app: FastifyInstance, config: RedditConfig, fetcher?: typeof fetch) {
  const client = createRedditClient(config, fetcher);
  app.post('/reddit/capture', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request) => {
    const { sourceUrl } = z.object({ sourceUrl: z.url().max(4096) }).strict().parse(request.body);
    try {
      return await client.capture(sourceUrl);
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(502, 'REDDIT_API_RESPONSE_INVALID', 'Reddit capture could not be completed');
    }
  });
}
