import type { Database } from '../db.js';
import type { CanonicalPayload } from '../contracts/saved-item.js';
import { collectMediaCandidates } from './candidates.js';
import { DownloadError, downloadImage, downloadVideo, type DownloadOptions } from './download.js';
import { extractPlatformVideo } from './video-extractor.js';

export type MediaJob = { id: string; saved_item_id: string; field_path: string; role: string; source_url: string; attempts: number; platform: string | null; page_url: string | null };
export type MediaWorkerOptions = Omit<DownloadOptions, 'maxBytes'> & {
  maxImageBytes: number;
  maxVideoBytes: number;
  downloadDirectVideo?: typeof downloadVideo;
  extractVideo?: typeof extractPlatformVideo;
};

type QueryExecutor = { query(text: string, values?: any[]): Promise<any> };

export async function enqueueMediaJobs(db: QueryExecutor, savedItemId: string, payload: CanonicalPayload) {
  for (const candidate of collectMediaCandidates(payload)) {
    await db.query(
      `INSERT INTO media_download_jobs (saved_item_id, media_id, field_path, role, source_url)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (saved_item_id, field_path, source_url) DO NOTHING`,
      [savedItemId, candidate.mediaId, candidate.fieldPath, candidate.role, candidate.sourceUrl],
    );
  }
}

async function claimJob(db: Database): Promise<MediaJob | null> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query<MediaJob>(
      `SELECT j.id, j.saved_item_id, j.field_path, j.role, j.source_url, j.attempts,
              s.platform, s.source_url AS page_url
       FROM media_download_jobs j JOIN saved_items s ON s.id = j.saved_item_id
       WHERE j.status = 'pending' AND j.next_attempt_at <= now()
       ORDER BY j.created_at FOR UPDATE OF j SKIP LOCKED LIMIT 1`,
    );
    const job = result.rows[0];
    if (job) await client.query("UPDATE media_download_jobs SET status = 'downloading', attempts = attempts + 1, updated_at = now() WHERE id = $1", [job.id]);
    await client.query('COMMIT');
    return job ?? null;
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
}

function postgresPath(fieldPath: string) { return fieldPath.split('.').map((part) => /^\d+$/.test(part) ? Number(part) : part); }

export async function downloadJobVideo(job: MediaJob, options: MediaWorkerOptions) {
  const downloadOptions = {
    mediaRoot: options.mediaRoot, maxBytes: options.maxVideoBytes,
    maxRedirects: options.maxRedirects, timeoutMs: options.timeoutMs,
  };
  let directError: unknown;
  if (job.source_url !== job.page_url) {
    try { return await (options.downloadDirectVideo ?? downloadVideo)(job.source_url, downloadOptions); }
    catch (error) { directError = error; }
  }
  if (job.platform && job.page_url) {
    try {
      const position = Number(job.field_path.split('.')[1] ?? 0);
      return await (options.extractVideo ?? extractPlatformVideo)(job.page_url, {
        ...downloadOptions, platform: job.platform,
        position: Number.isInteger(position) ? position : 0,
      });
    } catch (error) {
      if (directError instanceof DownloadError && directError.code === 'MEDIA_SOURCE_EXPIRED') throw directError;
      throw error;
    }
  }
  if (directError) throw directError;
  return await (options.downloadDirectVideo ?? downloadVideo)(job.source_url, downloadOptions);
}

export async function processOneMediaJob(db: Database, options: MediaWorkerOptions) {
  const job = await claimJob(db);
  if (!job) return false;
  try {
    const downloadOptions = { mediaRoot: options.mediaRoot,
      maxBytes: job.role === 'video' ? options.maxVideoBytes : options.maxImageBytes,
      maxRedirects: options.maxRedirects, timeoutMs: options.timeoutMs };
    const result = job.role === 'video'
      ? await downloadJobVideo(job, options)
      : await downloadImage(job.source_url, downloadOptions);
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query('UPDATE saved_items SET payload = jsonb_set(payload, $1::text[], to_jsonb($2::text), true), updated_at = now() WHERE id = $3', [postgresPath(job.field_path), result.storagePath, job.saved_item_id]);
      await client.query('DELETE FROM media_download_jobs WHERE id = $1', [job.id]);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  } catch (error) {
    const known = error instanceof DownloadError ? error : new DownloadError('MEDIA_DOWNLOAD_FAILED', 'Media download failed', true);
    const nextAttempts = job.attempts + 1;
    const retry = known.retryable && nextAttempts < 3;
    await db.query(
      `UPDATE media_download_jobs SET status = $2, last_error = $3,
       next_attempt_at = now() + ($4 * interval '1 second'), updated_at = now() WHERE id = $1`,
      [job.id, retry ? 'pending' : 'failed', known.causeCode ? `${known.code}:${known.causeCode}` : known.code, 2 ** nextAttempts * 30],
    );
    if (!retry) {
      const issue = { stage: 'media_download', code: known.code, message: known.message.slice(0, 500), retryable: known.retryable };
      await db.query(
        `UPDATE saved_items SET process_status = CASE WHEN process_status = 'complete' THEN 'partial' ELSE process_status END,
         payload = payload || jsonb_build_object(
           'processing', COALESCE(payload -> 'processing', '{}'::jsonb) || jsonb_build_object(
             'processorVersion', COALESCE(payload #> '{processing,processorVersion}', '1'::jsonb),
             'attempts', COALESCE(payload #> '{processing,attempts}', '0'::jsonb),
             'issues', COALESCE(payload #> '{processing,issues}', '[]'::jsonb) || $1::jsonb
           )
         ), updated_at = now() WHERE id = $2`,
        [JSON.stringify([issue]), job.saved_item_id],
      );
    }
  }
  return true;
}

export function startMediaWorker(db: Database, options: MediaWorkerOptions, concurrency: number) {
  let stopped = false;
  const recoverInterruptedJobs = db
    .query(
      "UPDATE media_download_jobs SET status = 'pending', updated_at = now() WHERE status = 'downloading' AND updated_at < now() - interval '15 minutes'",
    )
    .catch(() => undefined);
  const runners = Array.from({ length: concurrency }, async () => {
    await recoverInterruptedJobs;
    while (!stopped) {
      const worked = await processOneMediaJob(db, options).catch(() => false);
      if (!worked) await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
  });
  const cleanIdempotencyKeys = () => void db.query("DELETE FROM idempotency_keys WHERE created_at < now() - interval '30 days'").catch(() => undefined);
  cleanIdempotencyKeys();
  const cleanupTimer = setInterval(cleanIdempotencyKeys, 60 * 60 * 1000);
  cleanupTimer.unref();
  return async () => { stopped = true; clearInterval(cleanupTimer); await Promise.all(runners); };
}
