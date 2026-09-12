import type { Database } from '../db.js';
import { savedItems } from '../saved-items/service.js';
import { mobileCapture } from '../mobile-capture.js';

async function claimSocial(db: Database) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query<{ id: string; source_url: string }>(
      `SELECT id, source_url FROM saved_items
       WHERE item_type = 'social' AND process_status = 'pending'
         AND payload #> '{processing,methods}' ? 'social-capture'
       ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1`,
    );
    const job = result.rows[0];
    if (job) await client.query("UPDATE saved_items SET process_status = 'processing', updated_at = now() WHERE id = $1", [job.id]);
    await client.query('COMMIT');
    return job || null;
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}

export async function processOneSocialItem(db: Database, options: Record<string, unknown> = {}) {
  const job = await claimSocial(db);
  if (!job) return false;
  const items = savedItems(db);
  try {
    const { buildManualCapture, runCaptureEnrichment, normalizeSavedItem, writableSavedItem } = await mobileCapture();
    const current = await items.get(String(job.id));
    const capture = buildManualCapture(job.source_url);
    if (!capture?.identity?.platform) throw new Error('Social capture adapter is unavailable');
    const initial = normalizeSavedItem({ ...current, _capture: {
      sourceUrl: job.source_url, identity: capture.identity, state: 'pending', attempts: current.payload.processing?.attempts ?? 0,
    } });
    const processed = await runCaptureEnrichment(initial, async (item: Record<string, unknown>, patch: Record<string, unknown>) => {
      const next = { ...item, ...patch };
      const payload = next.payload as { processing?: Record<string, unknown> };
      next.payload = { ...payload, processing: { ...payload.processing, methods: ['social-capture'] } };
      const saved = await items.update(String(job.id), writableSavedItem(next));
      return { ...next, ...saved };
    }, options);
    console.info(JSON.stringify({ event: 'social_capture', itemId: job.id, status: processed.processStatus }));
  } catch (error) {
    const status = await items.get(String(job.id));
    if (status.processStatus === 'processing') {
      await items.update(String(job.id), { processStatus: 'failed', payload: {
        ...status.payload, processing: { processorVersion: 1,
          attempts: status.payload.processing?.attempts ?? 1, methods: ['social-capture'],
          issues: [{ stage: 'extraction', code: 'CAPTURE_FAILED', message: 'Social capture failed', retryable: true }] },
      } });
    }
    console.info(JSON.stringify({ event: 'social_capture', itemId: job.id, status: 'failed' }));
    void error;
  }
  return true;
}

export function startSocialWorker(db: Database) {
  let stopped = false;
  const recovered = db.query("UPDATE saved_items SET process_status = 'pending', updated_at = now() WHERE item_type = 'social' AND process_status = 'processing' AND payload #> '{processing,methods}' ? 'social-capture' AND updated_at < now() - interval '15 minutes'")
    .catch(() => undefined);
  const run = (async () => {
    await recovered;
    while (!stopped) {
      const worked = await processOneSocialItem(db).catch(() => false);
      if (!worked) await new Promise(resolve => setTimeout(resolve, 1_000));
    }
  })();
  return async () => { stopped = true; await run; };
}
