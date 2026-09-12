import assert from 'node:assert/strict';
import test from 'node:test';

import {
  claimVideoTranscription,
  enqueueVideoTranscription,
  finishVideoItem,
  recoverVideoTranscription,
  retryVideoTranscription,
  startVideoItem,
} from './video-transcription-state.mjs';

const video = (sourceUrl) => ({ type: 'video', sourceUrl });
const xVideo =
  'https://video.twimg.com/ext_tw_video/123/pu/vid/avc1/video.mp4?token=secret';

test('enqueues ordered carousel videos after enrichment and keeps images out', () => {
  const payload = enqueueVideoTranscription(
    {
      media: [
        { type: 'image' },
        video(xVideo),
        { type: 'image' },
        video(xVideo),
      ],
    },
    'twitter',
  );
  assert.deepEqual(
    payload.transcript.items.map((part) => part.media_index),
    [1, 3],
  );
  assert.equal(payload.jobs.transcription.state, 'pending');
  assert.equal(
    claimVideoTranscription(claimVideoTranscription(payload)).jobs.transcription
      .attempts,
    1,
  );
});

test('does not enqueue public transcripts or posts without video', () => {
  const publicCaption = {
    media: [video(xVideo)],
    transcript: { state: 'complete', text: 'Caption' },
  };
  assert.equal(
    enqueueVideoTranscription(publicCaption, 'twitter'),
    publicCaption,
  );
  assert.equal(
    enqueueVideoTranscription({ media: [{ type: 'image' }] }, 'twitter')
      .transcript.state,
    'not_applicable',
  );
});

test('marks unsupported media unavailable and rejects unsafe download hosts', () => {
  const payload = enqueueVideoTranscription(
    { media: [video('https://127.0.0.1/video.mp4')] },
    'twitter',
  );
  assert.equal(payload.transcript.state, 'unavailable');
  assert.equal(payload.jobs.transcription.state, 'unavailable');
  assert.equal(
    enqueueVideoTranscription(
      { media: [video('https://u@video.twimg.com/video.mp4')] },
      'twitter',
    ).transcript.state,
    'unavailable',
  );
});

test('accepts observed direct video hosts across supported social platforms', () => {
  const cases = [
    ['twitter', 'https://video.twimg.com/video.mp4'],
    ['instagram', 'https://instagram.fbcdn.net/video.mp4'],
    ['threads', 'https://instagram.fbcdn.net/video.mp4'],
    ['linkedin', 'https://dms.licdn.com/video.mp4'],
    ['tiktok', 'https://v16-webapp-prime.tiktok.com/video/path'],
  ];
  for (const [platform, url] of cases) {
    assert.equal(
      enqueueVideoTranscription({ media: [video(url)] }, platform).transcript
        .state,
      'pending',
    );
  }
});

test('preserves completed slides through recovery and retry', () => {
  let payload = enqueueVideoTranscription(
    { media: [video(xVideo), video(xVideo)] },
    'twitter',
  );
  payload = claimVideoTranscription(payload);
  payload = startVideoItem(payload, 0);
  assert.equal(payload.transcript.items[0].state, 'running');
  payload = finishVideoItem(payload, 0, { text: 'First video' });
  payload = startVideoItem(payload, 1);
  payload = recoverVideoTranscription(payload);
  assert.equal(payload.jobs.transcription.state, 'pending');
  assert.equal(payload.transcript.items[0].state, 'complete');
  assert.equal(payload.transcript.items[1].state, 'pending');
  payload = claimVideoTranscription(payload);
  payload = finishVideoItem(payload, 1, {
    error: { code: 'no_audio_track', message: 'No audio' },
  });
  assert.equal(payload.transcript.state, 'partial');
  payload = retryVideoTranscription(payload);
  assert.deepEqual(
    payload.transcript.items.map((part) => part.state),
    ['complete', 'pending'],
  );
  payload = claimVideoTranscription(payload);
  payload = finishVideoItem(payload, 1, { text: 'Second video' });
  assert.equal(payload.transcript.state, 'complete');
  assert.equal(
    payload.transcript.text,
    'Video 1\nFirst video\n\nVideo 2\nSecond video',
  );
});

test('all failed items produce failed parent without retaining signed URLs', () => {
  let payload = claimVideoTranscription(
    enqueueVideoTranscription({ media: [video(xVideo)] }, 'twitter'),
  );
  payload = finishVideoItem(payload, 0, {
    error: { code: 'expired_media', message: 'Link expired' },
  });
  assert.equal(payload.transcript.state, 'failed');
  assert.doesNotMatch(
    JSON.stringify(payload.jobs.transcription),
    /token=secret/,
  );
});

test('rejects a transcript that would exceed the synced payload limit', () => {
  let payload = claimVideoTranscription(
    enqueueVideoTranscription({ media: [video(xVideo)] }, 'twitter'),
  );
  payload = finishVideoItem(payload, 0, { text: 'x'.repeat(450_001) });
  assert.equal(payload.transcript.state, 'failed');
  assert.equal(payload.transcript.items[0].error.code, 'transcript_limit');
});
