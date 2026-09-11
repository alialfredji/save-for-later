import assert from 'node:assert/strict';
import test from 'node:test';
import { collectMediaCandidates } from '../src/media/candidates.js';
import { DownloadError, validateRemoteUrl } from '../src/media/download.js';

test('collects only canonical images, thumbnails, and avatars needing storage', () => {
  const candidates = collectMediaCandidates({ schemaVersion: 1, author: { avatar: { sourceUrl: 'https://example.com/avatar.jpg' } }, media: [
    { id: 'a', type: 'image', sourceUrl: 'https://example.com/a.jpg', position: 0 },
    { id: 'v', type: 'video', sourceUrl: 'https://example.com/v.mp4', thumbnailSourceUrl: 'https://example.com/v.jpg', position: 1 },
    { id: 'done', type: 'image', sourceUrl: 'https://example.com/b.jpg', storagePath: 'sha256/a/a.jpg', position: 2 },
  ] });
  assert.deepEqual(candidates.map(({ role, fieldPath }) => [role, fieldPath]), [
    ['avatar', 'author.avatar.storagePath'], ['image', 'media.0.storagePath'], ['thumbnail', 'media.1.thumbnailStoragePath'],
  ]);
});

for (const unsafe of ['file:///etc/passwd', 'http://user:pass@example.com/a.jpg', 'http://127.0.0.1/a.jpg', 'http://[::1]/a.jpg', 'http://169.254.169.254/latest/meta-data']) {
  test(`rejects unsafe media URL ${unsafe}`, async () => {
    await assert.rejects(validateRemoteUrl(unsafe), (error) => error instanceof DownloadError && error.code.startsWith('UNSAFE_'));
  });
}
