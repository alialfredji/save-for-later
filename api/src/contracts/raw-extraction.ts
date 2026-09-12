import { z } from 'zod';

export const rawExtractionSchema = z.object({
  captureId: z.string().min(1).max(128),
  platform: z.string().min(1).max(128),
  sourceUrl: z.url().max(4096),
  extractor: z.record(z.string(), z.unknown()),
  data: z.record(z.string(), z.unknown()),
  capturedAt: z.iso.datetime({ offset: true }),
}).strict();

export type RawExtraction = z.infer<typeof rawExtractionSchema>;
