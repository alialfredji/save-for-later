import type { Database } from '../db.js';
import { ApiError } from '../errors.js';
import { parsePayload, type CanonicalPayload } from '../contracts/saved-item.js';
import { extractableVideoPlatforms } from './video-extractor.js';

type Job = { status: 'pending' | 'downloading' | 'failed'; last_error: string | null };
export type VideoDownloadStatus = {
  status: 'not_started' | 'pending' | 'downloading' | 'complete' | 'failed';
  storagePath?: string;
  refreshRequired?: boolean;
  error?: { code: string; message: string };
};

type SavedVideoRow = { payload: unknown; platform: string | null; source_url: string | null };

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

async function loadVideo(db: Database, savedItemId: string, mediaId: string, createYouTubeVideo = false) {
  const result = await db.query<SavedVideoRow>('SELECT payload, platform, source_url FROM saved_items WHERE id = $1', [savedItemId]);
  if (!result.rows[0]) throw new ApiError(404, 'SAVED_ITEM_NOT_FOUND', 'Saved item not found');
  const row = result.rows[0];
  const payload = parsePayload(row.payload);
  if (createYouTubeVideo && row.platform === 'youtube' && mediaId === 'youtube-video' && !(payload.media ?? []).some(media => media.id === mediaId)) {
    const thumbnail = (payload.media ?? []).find(media => media.type === 'thumbnail');
    const video = {
      id: mediaId, type: 'video' as const, position: 0,
      ...(thumbnail?.sourceUrl ? { thumbnailSourceUrl: thumbnail.sourceUrl } : {}),
      ...(thumbnail?.storagePath ? { thumbnailStoragePath: thumbnail.storagePath } : {}),
      ...(thumbnail?.width ? { width: thumbnail.width } : {}),
      ...(thumbnail?.height ? { height: thumbnail.height } : {}),
    };
    await db.query(
      `UPDATE saved_items SET payload = jsonb_set(payload, '{media}',
       COALESCE(payload -> 'media', '[]'::jsonb) || $1::jsonb, true), updated_at = now()
       WHERE id = $2`,
      [JSON.stringify([video]), savedItemId],
    );
    payload.media = [...(payload.media ?? []), video];
  }
  return { ...row, payload, ...videoAt(payload, mediaId) };
}

function jobSource(platform: string | null, pageUrl: string | null, media: { sourceUrl?: string | null }) {
  if (!platform || !extractableVideoPlatforms.has(platform)) {
    throw new ApiError(400, 'VIDEO_PLATFORM_UNSUPPORTED', 'Video downloads are not supported for this platform');
  }
  const sourceUrl = media.sourceUrl || pageUrl;
  if (!sourceUrl) throw new ApiError(409, 'VIDEO_SOURCE_UNAVAILABLE', 'This platform did not provide a downloadable video');
  return sourceUrl;
}

export async function getVideoDownloadStatus(db: Database, savedItemId: string, mediaId: string) {
  const { index, media, platform, source_url } = await loadVideo(db, savedItemId, mediaId);
  if (media.storagePath) return { status: 'complete', storagePath: media.storagePath } satisfies VideoDownloadStatus;
  const sourceUrl = jobSource(platform, source_url, media);
  const fieldPath = `media.${index}.storagePath`;
  const result = await db.query<Job>(
    `SELECT status, last_error FROM media_download_jobs
     WHERE saved_item_id = $1 AND field_path = $2 AND source_url = $3
     ORDER BY created_at DESC LIMIT 1`,
    [savedItemId, fieldPath, sourceUrl],
  );
  return publicStatus(result.rows[0]);
}

export async function requestVideoDownload(db: Database, savedItemId: string, mediaId: string) {
  const { index, media, platform, source_url } = await loadVideo(db, savedItemId, mediaId, true);
  if (media.storagePath) return { status: 'complete', storagePath: media.storagePath } satisfies VideoDownloadStatus;
  const sourceUrl = jobSource(platform, source_url, media);
  const fieldPath = `media.${index}.storagePath`;
  const existing = await db.query<Job>(
    `SELECT status, last_error FROM media_download_jobs
     WHERE saved_item_id = $1 AND field_path = $2 AND source_url = $3
     ORDER BY created_at DESC LIMIT 1`,
    [savedItemId, fieldPath, sourceUrl],
  );
  const job = existing.rows[0];
  if (job?.status === 'failed' && job.last_error?.startsWith('MEDIA_SOURCE_EXPIRED')) return publicStatus(job);
  if (job?.status === 'failed') {
    await db.query(
      `UPDATE media_download_jobs SET status = 'pending', attempts = 0, last_error = null,
       next_attempt_at = now(), updated_at = now()
       WHERE saved_item_id = $1 AND field_path = $2 AND source_url = $3`,
      [savedItemId, fieldPath, sourceUrl],
    );
  } else if (!job) {
    await db.query(
      `INSERT INTO media_download_jobs (saved_item_id, media_id, field_path, role, source_url)
       VALUES ($1, $2, $3, 'video', $4)
       ON CONFLICT (saved_item_id, field_path, source_url) DO NOTHING`,
      [savedItemId, media.id, fieldPath, sourceUrl],
    );
  }
  return { status: job?.status === 'downloading' ? 'downloading' : 'pending' } satisfies VideoDownloadStatus;
}
