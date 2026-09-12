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
  MEDIA_ROOT: z.string().min(1).default('./media'),
  MAX_IMAGE_BYTES: z.coerce.number().int().positive().default(20 * 1024 * 1024),
  MEDIA_DOWNLOAD_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),
  WEB_ORIGIN: z.preprocess((value) => value === '' ? undefined : value, z.string().url().optional()),
});

export type Config = {
  host: string;
  port: number;
  databaseUrl: string;
  apiToken: string;
  groqApiKey?: string;
  mediaRoot: string;
  maxImageBytes: number;
  mediaDownloadConcurrency: number;
  webOrigin?: string;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const value = envSchema.parse(env);
  return {
    host: value.HOST,
    port: value.PORT,
    databaseUrl: value.DATABASE_URL,
    apiToken: value.API_TOKEN,
    ...(value.GROQ_API_KEY ? { groqApiKey: value.GROQ_API_KEY } : {}),
    mediaRoot: resolve(value.MEDIA_ROOT),
    maxImageBytes: value.MAX_IMAGE_BYTES,
    mediaDownloadConcurrency: value.MEDIA_DOWNLOAD_CONCURRENCY,
    ...(value.WEB_ORIGIN ? { webOrigin: value.WEB_ORIGIN } : {}),
  };
}
