import assert from 'node:assert/strict';
import test from 'node:test';
import { collectMediaCandidates } from '../src/media/candidates.js';
import { DownloadError, createPinnedLookup, safeNetworkCauseCode, validateRedirectUrl, validateRemoteUrl } from '../src/media/download.js';
import { enqueueMediaJobs } from '../src/media/worker.js';

test('collects only canonical images, thumbnails, and avatars needing storage', () => {
  const candidates = collectMediaCandidates({ schemaVersion: 1, author: { avatar: { sourceUrl: 'https://example.com/avatar.jpg' } }, media: [
    { id: 'a', type: 'image', sourceUrl: 'https://example.com/a.jpg', position: 0 },
    { id: 't', type: 'thumbnail', sourceUrl: 'https://example.com/t.jpg', position: 1 },
    { id: 'v', type: 'video', sourceUrl: 'https://example.com/v.mp4', thumbnailSourceUrl: 'https://example.com/v.jpg', position: 1 },
    { id: 'audio', type: 'audio', sourceUrl: 'https://example.com/a.mp3', position: 2 },
    { id: 'done', type: 'image', sourceUrl: 'https://example.com/b.jpg', storagePath: 'sha256/a/a.jpg', position: 2 },
  ] });
  assert.deepEqual(candidates.map(({ role, fieldPath }) => [role, fieldPath]), [
    ['avatar', 'author.avatar.storagePath'], ['image', 'media.0.storagePath'], ['thumbnail', 'media.1.storagePath'], ['thumbnail', 'media.2.thumbnailStoragePath'],
  ]);
});

test('queues comment and article images only when those attachments exist', () => {
  const candidates = collectMediaCandidates({
    schemaVersion: 1,
    comments: {
      status: 'partial', capturedCount: 2, truncated: true,
      items: [
        { text: 'Text only', position: 0 },
        { text: 'Image', position: 1, media: [{ id: 'comment-image', type: 'image', sourceUrl: 'https://example.com/comment.jpg', position: 0 }] },
      ],
    },
    articles: [{ url: 'https://x.com/i/article/1', media: [{ id: 'article-image', type: 'image', sourceUrl: 'https://example.com/article.jpg', position: 0 }] }],
  });
  assert.deepEqual(candidates.map((candidate) => candidate.fieldPath), [
    'comments.items.1.media.0.storagePath',
    'articles.0.media.0.storagePath',
  ]);
});

test('pinned lookup returns the callback shape requested by Undici', async () => {
  const addresses = [{ address: '203.0.113.1', family: 4 as const }, { address: '2001:db8::1', family: 6 as const }];
  const lookup = createPinnedLookup(addresses);
  await new Promise<void>((resolve, reject) => lookup('example.com', { all: true }, (error, result) => {
    if (error) reject(error);
    else { assert.deepEqual(result, addresses); resolve(); }
  }));
  await new Promise<void>((resolve, reject) => lookup('example.com', {}, (error, address, family) => {
    if (error) reject(error);
    else { assert.equal(address, '203.0.113.1'); assert.equal(family, 4); resolve(); }
  }));
});

test('redirect targets are revalidated', async () => {
  await assert.rejects(validateRedirectUrl('http://127.0.0.1/image.jpg', new URL('https://example.com/start')), (error) => error instanceof DownloadError && error.code === 'UNSAFE_MEDIA_HOST');
});

test('network diagnostics retain only a safe cause code', () => {
  assert.equal(safeNetworkCauseCode({ cause: { code: 'ERR_INVALID_IP_ADDRESS', url: 'https://secret.example/?token=value' } }), 'ERR_INVALID_IP_ADDRESS');
  assert.equal(safeNetworkCauseCode({ code: 'https://secret.example/?token=value' }), undefined);
});

test('repeated media enqueue calls use the idempotent conflict guard', async () => {
  const keys = new Set<string>();
  const db = { query: async (sql: string, values: unknown[] = []) => {
    assert.match(sql, /ON CONFLICT .* DO NOTHING/);
    keys.add([values[0], values[2], values[4]].join(':'));
    return {};
  } };
  const payload = { schemaVersion: 1 as const, media: [{ id: 'a', type: 'image' as const, sourceUrl: 'https://example.com/a.jpg', position: 0 }] };
  await enqueueMediaJobs(db, 'saved-item-1', payload);
  await enqueueMediaJobs(db, 'saved-item-1', payload);
  assert.equal(keys.size, 1);
});

for (const unsafe of ['file:///etc/passwd', 'http://user:pass@example.com/a.jpg', 'http://127.0.0.1/a.jpg', 'http://[::1]/a.jpg', 'http://169.254.169.254/latest/meta-data']) {
  test(`rejects unsafe media URL ${unsafe}`, async () => {
    await assert.rejects(validateRemoteUrl(unsafe), (error) => error instanceof DownloadError && error.code.startsWith('UNSAFE_'));
  });
}
