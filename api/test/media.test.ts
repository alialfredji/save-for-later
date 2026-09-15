import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { collectMediaCandidates } from '../src/media/candidates.js';
import { DownloadError, createPinnedLookup, safeNetworkCauseCode, storeVideo, validateRedirectUrl, validateRemoteUrl } from '../src/media/download.js';
import { downloadJobVideo, enqueueMediaJobs } from '../src/media/worker.js';
import { extractPlatformVideo } from '../src/media/video-extractor.js';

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

const mp4 = Buffer.from('000000186674797069736f6d0000020069736f6d69736f32', 'hex');

async function* chunks(data: Buffer) {
  yield data.subarray(0, 8);
  yield data.subarray(8);
}

test('streams a signature-verified video into content-addressed storage', async () => {
  const root = await mkdtemp(join(tmpdir(), 'saved-video-'));
  try {
    const first = await storeVideo(chunks(mp4), 'video/mp4', { mediaRoot: root, maxBytes: 1024 });
    const second = await storeVideo(chunks(mp4), 'application/octet-stream', { mediaRoot: root, maxBytes: 1024 });
    assert.equal(first.storagePath, second.storagePath);
    assert.match(first.storagePath, /^sha256\/[a-f0-9]{2}\/[a-f0-9]{64}\.mp4$/);
    assert.deepEqual(await readFile(join(root, first.storagePath)), mp4);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('rejects oversized or invalid video bytes and removes temporary files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'saved-video-'));
  try {
    await assert.rejects(storeVideo(chunks(mp4), 'video/mp4', { mediaRoot: root, maxBytes: 8 }),
      (error) => error instanceof DownloadError && error.code === 'MEDIA_TOO_LARGE');
    await assert.rejects(storeVideo(chunks(Buffer.from('not-video')), 'video/mp4', { mediaRoot: root, maxBytes: 1024 }),
      (error) => error instanceof DownloadError && error.code === 'INVALID_MEDIA_TYPE');
    assert.deepEqual(await readdir(join(root, '.tmp')), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('extracts a social video into verified storage with bounded safe arguments', async () => {
  const root = await mkdtemp(join(tmpdir(), 'saved-video-extractor-'));
  try {
    const result = await extractPlatformVideo('https://www.youtube.com/shorts/video123', {
      mediaRoot: root,
      maxBytes: 1024,
      platform: 'youtube',
      run: async (command, args) => {
        assert.equal(command, 'yt-dlp');
        assert.ok(args.includes('--ignore-config'));
        assert.deepEqual(args.slice(args.indexOf('--js-runtimes'), args.indexOf('--js-runtimes') + 2), ['--js-runtimes', 'node']);
        assert.equal(args.includes('--max-downloads'), false);
        assert.ok(args.includes('--no-playlist'));
        assert.ok(args.includes('https://www.youtube.com/shorts/video123'));
        const output = args[args.indexOf('--output') + 1]!;
        const filepath = output.replace('%(ext)s', 'mp4');
        await writeFile(filepath, mp4);
        return filepath;
      },
    });
    assert.deepEqual(await readFile(join(root, result.storagePath)), mp4);
    assert.deepEqual((await readdir(join(root, '.tmp'))).filter(name => name.startsWith('extract-')), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('rejects extractor URLs that do not match the saved platform', async () => {
  await assert.rejects(
    extractPlatformVideo('https://example.com/video', {
      mediaRoot: '/tmp', maxBytes: 1024, platform: 'youtube', run: async () => '',
    }),
    (error) => error instanceof DownloadError && error.code === 'VIDEO_PLATFORM_URL_INVALID',
  );
});

test('uses the saved post URL extractor when a video has no direct media URL', async () => {
  const result = await downloadJobVideo(
    {
      id: 'job-1', saved_item_id: 'item-1', field_path: 'media.2.storagePath',
      role: 'video', source_url: 'https://www.youtube.com/watch?v=video123',
      page_url: 'https://www.youtube.com/watch?v=video123', platform: 'youtube', attempts: 0,
    },
    {
      mediaRoot: '/tmp', maxImageBytes: 1024, maxVideoBytes: 2048,
      extractVideo: async (url, options) => {
        assert.equal(url, 'https://www.youtube.com/watch?v=video123');
        assert.equal(options.platform, 'youtube');
        assert.equal(options.position, 2);
        assert.equal(options.maxBytes, 2048);
        return { storagePath: 'sha256/aa/video.mp4', checksum: 'a'.repeat(64), contentType: 'video/mp4', bytes: 128 };
      },
    },
  );
  assert.equal(result.storagePath, 'sha256/aa/video.mp4');
});

test('falls back from an expired platform CDN URL to extraction from the saved post', async () => {
  let extracted = false;
  const result = await downloadJobVideo(
    {
      id: 'job-2', saved_item_id: 'item-2', field_path: 'media.0.storagePath', role: 'video',
      source_url: 'https://v16-webapp-prime.tiktok.com/video/path',
      page_url: 'https://www.tiktok.com/@creator/video/123', platform: 'tiktok', attempts: 0,
    },
    {
      mediaRoot: '/tmp', maxImageBytes: 1024, maxVideoBytes: 2048,
      downloadDirectVideo: async () => { throw new DownloadError('MEDIA_SOURCE_EXPIRED', 'expired', false); },
      extractVideo: async () => {
        extracted = true;
        return { storagePath: 'sha256/bb/video.mp4', checksum: 'b'.repeat(64), contentType: 'video/mp4', bytes: 128 };
      },
    },
  );
  assert.equal(extracted, true);
  assert.equal(result.storagePath, 'sha256/bb/video.mp4');
});

test('preserves the expired-link status when direct and extractor paths both fail', async () => {
  await assert.rejects(
    downloadJobVideo(
      {
        id: 'job-3', saved_item_id: 'item-3', field_path: 'media.0.storagePath', role: 'video',
        source_url: 'https://video.twimg.com/video.mp4',
        page_url: 'https://x.com/creator/status/123', platform: 'twitter', attempts: 0,
      },
      {
        mediaRoot: '/tmp', maxImageBytes: 1024, maxVideoBytes: 2048,
        downloadDirectVideo: async () => { throw new DownloadError('MEDIA_SOURCE_EXPIRED', 'expired', false); },
        extractVideo: async () => { throw new DownloadError('MEDIA_EXTRACTOR_FAILED', 'failed', true); },
      },
    ),
    (error) => error instanceof DownloadError && error.code === 'MEDIA_SOURCE_EXPIRED',
  );
});
