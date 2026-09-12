import type { Database } from '../db.js';
import { ApiError } from '../errors.js';
import { validateWebUrl, WebIssue } from '../web/fetch.js';
import { savedItems } from './service.js';
import { mobileCapture } from '../mobile-capture.js';

export async function createFromLink(db: Database, input: {
  url: string; annotation?: string; tags?: string[]; listId?: string; idempotencyKey: string;
}, validateUrl: typeof validateWebUrl = validateWebUrl) {
  let url: URL;
  try { url = new URL(input.url); }
  catch { throw new ApiError(400, 'VALIDATION_ERROR', 'A valid HTTPS URL is required'); }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') || url.href.length > 4096) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'A credential-free HTTPS URL without a custom port is required');
  }
  try { await validateUrl(url.href); }
  catch (error) {
    if (error instanceof WebIssue) throw new ApiError(400, error.code, error.message);
    throw error;
  }

  const { buildManualCapture, normalizeSavedItem, writableSavedItem } = await mobileCapture();
  const capture = buildManualCapture(url.href);
  const item = capture?.identity?.platform
    ? writableSavedItem(normalizeSavedItem({ payload: capture, annotation: input.annotation ?? '', tags: input.tags ?? [], listId: input.listId }))
    : { itemType: 'link', sourceUrl: url.href, canonicalUrl: url.href,
        annotation: input.annotation ?? '', tags: input.tags ?? [], listId: input.listId, processStatus: 'pending',
        payload: { schemaVersion: 1 } };
  if (item.itemType === 'social') {
    item.payload.processing = { processorVersion: 1, attempts: 0, methods: ['social-capture'], issues: [] };
  }
  return savedItems(db).create(item, input.idempotencyKey);
}
