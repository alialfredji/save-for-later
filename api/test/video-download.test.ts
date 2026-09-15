import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiError } from '../src/errors.js';
import { getVideoDownloadStatus, requestVideoDownload } from '../src/media/video-service.js';

function database(payload: Record<string, unknown>, initialJob?: { status: string; last_error: string | null }) {
  let job = initialJob;
  const calls: Array<{ sql: string; values: unknown[] }> = [];
  return {
    calls,
    db: {
      async query(sql: string, values: unknown[] = []) {
        calls.push({ sql, values });
        if (sql.startsWith('SELECT payload')) return { rows: [{ payload }] };
        if (sql.includes('SELECT status, last_error')) return { rows: job ? [job] : [] };
        if (sql.includes('INSERT INTO media_download_jobs')) {
          job = { status: 'pending', last_error: null };
          return { rows: [] };
        }
        if (sql.includes('UPDATE media_download_jobs')) {
          job = { status: 'pending', last_error: null };
          return { rows: [] };
        }
        throw new Error(`Unexpected query: ${sql}`);
      },
    } as any,
  };
}

const videoPayload = {
  schemaVersion: 1,
  media: [{ id: 'video-1', type: 'video', sourceUrl: 'https://cdn.example/video.mp4', position: 0 }],
};

test('enqueues only the selected saved video and exposes pending status', async () => {
  const state = database(videoPayload);
  assert.deepEqual(await requestVideoDownload(state.db, '42', 'video-1'), { status: 'pending' });
  const insert = state.calls.find(call => call.sql.includes('INSERT INTO media_download_jobs'))!;
  assert.deepEqual(insert.values, ['42', 'video-1', 'media.0.storagePath', 'https://cdn.example/video.mp4']);
  assert.deepEqual(await getVideoDownloadStatus(state.db, '42', 'video-1'), { status: 'pending' });
});

test('returns an existing stored video without creating a job', async () => {
  const state = database({ ...videoPayload, media: [{ ...videoPayload.media[0], storagePath: 'sha256/aa/video.mp4' }] });
  assert.deepEqual(await requestVideoDownload(state.db, '42', 'video-1'), {
    status: 'complete', storagePath: 'sha256/aa/video.mp4',
  });
  assert.equal(state.calls.some(call => call.sql.includes('INSERT INTO media_download_jobs')), false);
});

test('marks expired video links as requiring a capture refresh', async () => {
  const state = database(videoPayload, { status: 'failed', last_error: 'MEDIA_SOURCE_EXPIRED:HTTP_403' });
  const status = await requestVideoDownload(state.db, '42', 'video-1');
  assert.equal(status.status, 'failed');
  assert.equal(status.refreshRequired, true);
  assert.equal(status.error?.code, 'MEDIA_SOURCE_EXPIRED');
});

test('rejects non-video media and missing source URLs', async () => {
  const image = database({ schemaVersion: 1, media: [{ id: 'image-1', type: 'image', sourceUrl: 'https://example.com/a.jpg', position: 0 }] });
  await assert.rejects(requestVideoDownload(image.db, '42', 'image-1'),
    (error) => error instanceof ApiError && error.code === 'MEDIA_NOT_VIDEO');
  const missing = database({ schemaVersion: 1, media: [{ id: 'video-1', type: 'video', position: 0 }] });
  await assert.rejects(requestVideoDownload(missing.db, '42', 'video-1'),
    (error) => error instanceof ApiError && error.code === 'VIDEO_SOURCE_UNAVAILABLE');
});
