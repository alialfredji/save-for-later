import assert from 'node:assert/strict';
import test from 'node:test';
import { createSavedItemSchema, MAX_COMMENTS, MAX_MEDIA_ITEMS, parsePayload } from '../src/contracts/saved-item.js';
import { ApiError } from '../src/errors.js';

const base = { itemType: 'social', platform: 'future-platform', sourceUrl: 'https://example.com/post/1', processStatus: 'complete', annotation: '', payload: { schemaVersion: 1 }, tags: [] };

test('accepts provider-independent data without a central platform list', () => {
  assert.equal(createSavedItemSchema.parse(base).platform, 'future-platform');
});

test('rejects provider-shaped and unknown payload fields', () => {
  assert.throws(() => createSavedItemSchema.parse({ ...base, payload: { schemaVersion: 1, tiktokData: {} } }));
});

test('enforces media, comment, and total transcript limits', () => {
  const media = Array.from({ length: MAX_MEDIA_ITEMS + 1 }, (_, i) => ({ id: String(i), type: 'image', position: i }));
  assert.throws(() => parsePayload({ schemaVersion: 1, media }));
  const comments = Array.from({ length: MAX_COMMENTS + 1 }, (_, i) => ({ id: String(i), text: 'x', position: i }));
  assert.throws(() => parsePayload({ schemaVersion: 1, comments: { status: 'complete', capturedCount: comments.length, truncated: false, items: comments } }));
  assert.throws(() => parsePayload({ schemaVersion: 1, media: [{ id: '1', type: 'video', position: 0, transcript: { status: 'complete', text: 'x'.repeat(1024 * 1024 + 1) } }] }));
  assert.equal(parsePayload({ schemaVersion: 1, media: [{ id: '1', type: 'video', position: 0, transcript: { status: 'complete', text: 'x'.repeat(200_000) } }] }).media?.[0]?.transcript?.text?.length, 200_000);
});

test('accepts bounded article and comment media in version 1 payloads', () => {
  const payload = parsePayload({
    schemaVersion: 1,
    author: { name: 'Creator', followers: 42 },
    comments: {
      status: 'partial', capturedCount: 1, reportedCount: 10, truncated: true,
      items: [{ text: 'Reply', likes: 0, position: 0, media: [{ id: 'reply-image', type: 'image', sourceUrl: 'https://example.com/reply.jpg', position: 0 }] }],
    },
    articles: [{ url: 'https://x.com/i/article/123', sourcePostUrl: 'https://x.com/a/status/1', title: 'Article', text: 'Full body' }],
  });
  assert.equal(payload.author?.followers, 42);
  assert.equal(payload.comments?.items[0]?.likes, 0);
  assert.equal(payload.articles?.[0]?.text, 'Full body');
});

test('accepts local video transcription jobs and rejects extra error fields', () => {
  const payload = {
    schemaVersion: 1,
    media: [{ id: 'video-1', type: 'video', position: 0 }],
    transcript: { state: 'pending', engine: 'apple_speech_transcriber', text: '', items: [{ media_index: 0, state: 'pending', text: '', error: null }] },
    jobs: { transcription: { state: 'pending', attempts: 0, updated_at: new Date().toISOString(), error: null } },
  };
  assert.equal(parsePayload(payload).jobs?.transcription.state, 'pending');
  assert.throws(() => parsePayload({ ...payload, jobs: { transcription: { ...payload.jobs.transcription, error: { code: 'failed', message: 'Failed', url: 'https://private.example/video' } } } }));
});

test('uses a conflict for an explicit unsupported schema version', () => {
  assert.throws(() => parsePayload({ schemaVersion: 2 }), (error) => error instanceof ApiError && error.statusCode === 409);
});

test('accepts canonical Substack article fields and rejects provider internals', () => {
  const payload = { schemaVersion: 1, content: { kind: 'article', title: 'A public post', description: 'Summary', siteName: 'The Publication', text: 'Public body' }, media: [{ id: 'cover', type: 'image', position: 0, sourceUrl: 'https://substack-post-media.s3.amazonaws.com/public/images/cover.jpg' }] };
  assert.equal(createSavedItemSchema.parse({ ...base, platform: 'substack', payload }).payload.content?.kind, 'article');
  assert.throws(() => parsePayload({ ...payload, content: { ...payload.content, muxPlaybackId: 'private' } }));
});
