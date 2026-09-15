import assert from 'node:assert/strict';
import test from 'node:test';
import {
  prepareVideoDownload,
  VideoDownloadCancelledError,
} from './video-download-flow.mjs';

const video = {
  id: 'video-1',
  type: 'video',
  sourceUrl: 'https://cdn.example/video.mp4',
};

test('reuses an existing stored video without starting a job', async () => {
  let starts = 0;
  const result = await prepareVideoDownload({
    savedItemId: '42',
    video: { ...video, storagePath: 'sha256/aa/video.mp4' },
    start: async () => {
      starts += 1;
    },
    status: async () => {},
  });
  assert.equal(result.storagePath, 'sha256/aa/video.mp4');
  assert.equal(starts, 0);
});

test('polls a pending job until its stored path is ready', async () => {
  const states = [];
  const result = await prepareVideoDownload({
    savedItemId: '42',
    video,
    start: async () => ({ status: 'pending' }),
    status: async () => ({
      status: 'complete',
      storagePath: 'sha256/aa/video.mp4',
    }),
    wait: async () => {},
    onState: (state) => states.push(state),
  });
  assert.equal(result.storagePath, 'sha256/aa/video.mp4');
  assert.deepEqual(states, ['preparing']);
});

test('refreshes an expired source once and retries with the replacement video', async () => {
  const started = [];
  const states = [];
  const result = await prepareVideoDownload({
    savedItemId: '42',
    video,
    start: async (_id, mediaId) => {
      started.push(mediaId);
      return started.length === 1
        ? { status: 'failed', refreshRequired: true }
        : { status: 'complete', storagePath: 'sha256/bb/fresh.mp4' };
    },
    status: async () => {},
    refresh: async () => ({
      ...video,
      id: 'fresh-video',
      sourceUrl: 'https://cdn.example/fresh.mp4',
    }),
    onState: (state) => states.push(state),
  });
  assert.deepEqual(started, ['video-1', 'fresh-video']);
  assert.deepEqual(states, ['refreshing']);
  assert.equal(result.storagePath, 'sha256/bb/fresh.mp4');
});

test('stops polling when the detail screen is no longer active', async () => {
  let active = true;
  await assert.rejects(
    prepareVideoDownload({
      savedItemId: '42',
      video,
      start: async () => ({ status: 'pending' }),
      status: async () => ({ status: 'pending' }),
      wait: async () => {
        active = false;
      },
      shouldContinue: () => active,
    }),
    VideoDownloadCancelledError,
  );
});
