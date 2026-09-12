import type { Database } from '../db.js';
import { parsePayload } from '../contracts/saved-item.js';
import { enqueueMediaJobs } from '../media/worker.js';
import { extractWebContent } from './extract.js';
import { fetchWebLink, WebIssue } from './fetch.js';
import { extractMediumFeedContent, mediumFeedUrl } from './medium.js';

type LinkJob = { id: string; source_url: string; payload: ReturnType<typeof parsePayload> };

async function claimLink(db: Database): Promise<LinkJob | null> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query<LinkJob>(
      `SELECT id, source_url, payload FROM saved_items
       WHERE item_type = 'link' AND process_status = 'pending'
       AND (payload #>> '{processing,lastAttemptAt}' IS NULL OR
         (payload #>> '{processing,lastAttemptAt}')::timestamptz < now() - interval '30 seconds')
       ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1`,
    );
    const job = result.rows[0];
    if (job) {
      const processing = { processorVersion: 1, attempts: (job.payload.processing?.attempts || 0) + 1,
        lastAttemptAt: new Date().toISOString(), issues: job.payload.processing?.issues || [] };
      await client.query("UPDATE saved_items SET process_status = 'processing', payload = jsonb_set(payload, '{processing}', $2::jsonb, true), updated_at = now() WHERE id = $1", [job.id, JSON.stringify(processing)]);
      job.payload.processing = processing;
    }
    await client.query('COMMIT');
    return job || null;
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
}

export async function processOneWebLink(db: Database, fetcher: typeof fetchWebLink = fetchWebLink) {
  const job = await claimLink(db);
  if (!job) return false;
  const started = Date.now();
  try {
    let response: Awaited<ReturnType<typeof fetchWebLink>>;
    let extracted: ReturnType<typeof extractWebContent>;
    let methods: string[] | null = null;
    try {
      response = await fetcher(job.source_url);
      extracted = extractWebContent(response);
    } catch (error) {
      const feedUrl = mediumFeedUrl(job.source_url);
      if (!(error instanceof WebIssue) || error.code !== 'HTTP_BLOCKED' || !feedUrl) throw error;
      try {
        response = await fetcher(feedUrl);
        extracted = extractMediumFeedContent(response, job.source_url);
        methods = ['medium-rss'];
      } catch { throw error; }
    }
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query<{ payload: ReturnType<typeof parsePayload> }>('SELECT payload FROM saved_items WHERE id = $1 FOR UPDATE', [job.id]);
      if (current.rows[0]) {
        const previous = current.rows[0].payload;
        const media = extracted.payload.media?.map((item) => {
          const archived = previous.media?.find((old) => old.sourceUrl === item.sourceUrl && old.storagePath);
          return archived ? { ...item, storagePath: archived.storagePath } : item;
        });
        const payload = parsePayload({ ...previous, ...extracted.payload,
          ...(media ? { media } : {}),
          processing: { ...previous.processing, processorVersion: 1,
            attempts: job.payload.processing!.attempts, lastAttemptAt: job.payload.processing!.lastAttemptAt,
            methods: methods || (response.contentType.startsWith('image/') ? ['image'] : response.contentType === 'text/plain' ? ['plain-text'] : ['html', 'metadata']),
            issues: extracted.issues || [] } });
        await client.query('UPDATE saved_items SET canonical_url = $2, process_status = $3, payload = $4::jsonb, updated_at = now() WHERE id = $1',
          [job.id, extracted.canonicalUrl, extracted.status, JSON.stringify(payload)]);
        await enqueueMediaJobs(client, job.id, payload);
      }
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
    console.info(JSON.stringify({ event: 'web_capture', itemId: job.id, status: extracted.status, bytes: response.bytes, durationMs: Date.now() - started }));
  } catch (error) {
    const issue = error instanceof WebIssue ? error : new WebIssue('HTML_PARSE_FAILED', 'The page could not be processed', true);
    const attempts = job.payload.processing!.attempts;
    const retry = issue.retryable && attempts < 2;
    const processing = { ...job.payload.processing, issues: [{ stage: 'web', code: issue.code, message: issue.message, retryable: issue.retryable }] };
    await db.query("UPDATE saved_items SET process_status = $2, payload = jsonb_set(payload, '{processing}', $3::jsonb, true), updated_at = now() WHERE id = $1",
      [job.id, retry ? 'pending' : 'failed', JSON.stringify(processing)]);
    console.info(JSON.stringify({ event: 'web_capture', itemId: job.id, status: retry ? 'retry' : 'failed', code: issue.code, durationMs: Date.now() - started }));
  }
  return true;
}

export function startWebWorker(db: Database) {
  let stopped = false;
  const recovered = db.query("UPDATE saved_items SET process_status = 'pending', updated_at = now() WHERE item_type = 'link' AND process_status = 'processing' AND updated_at < now() - interval '15 minutes'")
    .catch(() => undefined);
  const run = (async () => {
    await recovered;
    while (!stopped) {
      const worked = await processOneWebLink(db).catch(() => false);
      if (!worked) await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
  })();
  return async () => { stopped = true; await run; };
}
