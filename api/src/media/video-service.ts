import type { Database } from '../db.js';
import { ApiError } from '../errors.js';
import { parsePayload, type CanonicalPayload } from '../contracts/saved-item.js';

type Job = { status: 'pending' | 'downloading' | 'failed'; last_error: string | null };
export type VideoDownloadStatus = {
  status: 'not_started' | 'pending' | 'downloading' | 'complete' | 'failed';
  storagePath?: string;
  refreshRequired?: boolean;
  error?: { code: string; message: string };
};

function videoAt(payload: CanonicalPayload, mediaId: string) {
  const index = (payload.media ?? []).findIndex(media => media.id === mediaId);
  const media = index >= 0 ? payload.media![index]! : undefined;
  if (!media) throw new ApiError(404, 'VIDEO_NOT_FOUND', 'Video was not found on this saved item');
  if (media.type !== 'video') throw new ApiError(400, 'MEDIA_NOT_VIDEO', 'Selected media is not a video');
  return { index, media };
}

function publicStatus(job?: Job): VideoDownloadStatus {
  if (!job) return { status: 'not_started' };
  if (job.status !== 'failed') return { status: job.status };
  const code = job.last_error?.split(':', 1)[0] || 'MEDIA_DOWNLOAD_FAILED';
  const refreshRequired = code === 'MEDIA_SOURCE_EXPIRED';
  return {
    status: 'failed',
    refreshRequired,
    error: {
      code,
      message: refreshRequired
        ? 'The video link expired and the post needs to be refreshed.'
        : 'The video could not be stored. Please try again.',
    },
  };
}

async function loadVideo(db: Database, savedItemId: string, mediaId: string) {
  const result = await db.query<{ payload: unknown }>('SELECT payload FROM saved_items WHERE id = $1', [savedItemId]);
  if (!result.rows[0]) throw new ApiError(404, 'SAVED_ITEM_NOT_FOUND', 'Saved item not found');
  const payload = parsePayload(result.rows[0].payload);
  return { payload, ...videoAt(payload, mediaId) };
}

export async function getVideoDownloadStatus(db: Database, savedItemId: string, mediaId: string) {
  const { index, media } = await loadVideo(db, savedItemId, mediaId);
  if (media.storagePath) return { status: 'complete', storagePath: media.storagePath } satisfies VideoDownloadStatus;
  if (!media.sourceUrl) return { status: 'failed', error: { code: 'VIDEO_SOURCE_UNAVAILABLE', message: 'This platform did not provide a downloadable video.' } } satisfies VideoDownloadStatus;
  const fieldPath = `media.${index}.storagePath`;
  const result = await db.query<Job>(
    `SELECT status, last_error FROM media_download_jobs
     WHERE saved_item_id = $1 AND field_path = $2 AND source_url = $3
     ORDER BY created_at DESC LIMIT 1`,
    [savedItemId, fieldPath, media.sourceUrl],
  );
  return publicStatus(result.rows[0]);
}

export async function requestVideoDownload(db: Database, savedItemId: string, mediaId: string) {
  const { index, media } = await loadVideo(db, savedItemId, mediaId);
  if (media.storagePath) return { status: 'complete', storagePath: media.storagePath } satisfies VideoDownloadStatus;
  if (!media.sourceUrl) throw new ApiError(409, 'VIDEO_SOURCE_UNAVAILABLE', 'This platform did not provide a downloadable video');
  const fieldPath = `media.${index}.storagePath`;
  const existing = await db.query<Job>(
    `SELECT status, last_error FROM media_download_jobs
     WHERE saved_item_id = $1 AND field_path = $2 AND source_url = $3
     ORDER BY created_at DESC LIMIT 1`,
    [savedItemId, fieldPath, media.sourceUrl],
  );
  const job = existing.rows[0];
  if (job?.status === 'failed' && job.last_error?.startsWith('MEDIA_SOURCE_EXPIRED')) return publicStatus(job);
  if (job?.status === 'failed') {
    await db.query(
      `UPDATE media_download_jobs SET status = 'pending', attempts = 0, last_error = null,
       next_attempt_at = now(), updated_at = now()
       WHERE saved_item_id = $1 AND field_path = $2 AND source_url = $3`,
      [savedItemId, fieldPath, media.sourceUrl],
    );
  } else if (!job) {
    await db.query(
      `INSERT INTO media_download_jobs (saved_item_id, media_id, field_path, role, source_url)
       VALUES ($1, $2, $3, 'video', $4)
       ON CONFLICT (saved_item_id, field_path, source_url) DO NOTHING`,
      [savedItemId, media.id, fieldPath, media.sourceUrl],
    );
  }
  return { status: job?.status === 'downloading' ? 'downloading' : 'pending' } satisfies VideoDownloadStatus;
}
