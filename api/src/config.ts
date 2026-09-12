import { resolve } from 'node:path';
import { z } from 'zod';

const envSchema = z.object({
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().url(),
  API_TOKEN: z.string().min(32, 'API_TOKEN must contain at least 32 characters'),
  GROQ_API_KEY: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().min(1).optional(),
  ),
  REDDIT_ENABLED: z.enum(['true', 'false']).default('false'),
  REDDIT_CLIENT_ID: z.string().optional(),
  REDDIT_CLIENT_SECRET: z.string().optional(),
  REDDIT_USER_AGENT: z.string().optional(),
  MEDIA_ROOT: z.string().min(1).default('./media'),
  MAX_IMAGE_BYTES: z.coerce.number().int().positive().default(20 * 1024 * 1024),
  MEDIA_DOWNLOAD_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
});

export type Config = {
  host: string;
  port: number;
  databaseUrl: string;
  apiToken: string;
  groqApiKey?: string;
  reddit?: { enabled: boolean; clientId?: string; clientSecret?: string; userAgent?: string };
  mediaRoot: string;
  maxImageBytes: number;
  mediaDownloadConcurrency: number;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const value = envSchema.parse(env);
  return {
    host: value.HOST,
    port: value.PORT,
    databaseUrl: value.DATABASE_URL,
    apiToken: value.API_TOKEN,
    ...(value.GROQ_API_KEY ? { groqApiKey: value.GROQ_API_KEY } : {}),
    reddit: {
      enabled: value.REDDIT_ENABLED === 'true',
      clientId: value.REDDIT_CLIENT_ID,
      clientSecret: value.REDDIT_CLIENT_SECRET,
      userAgent: value.REDDIT_USER_AGENT,
    },
    mediaRoot: resolve(value.MEDIA_ROOT),
    maxImageBytes: value.MAX_IMAGE_BYTES,
    mediaDownloadConcurrency: value.MEDIA_DOWNLOAD_CONCURRENCY,
  };
}
