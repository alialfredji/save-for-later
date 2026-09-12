import assert from 'node:assert/strict';
import test from 'node:test';
import { createRedditClient } from '../src/capture/reddit/client.js';
import { normalizeRedditListing } from '../src/capture/reddit/extract.js';
import { buildApp } from '../src/app.js';
import type { Database } from '../src/db.js';

const identity = { platform: 'reddit' as const, objectType: 'post' as const,
  platformItemId: 'abc123', sourceUrl: 'https://redd.it/abc123',
  canonicalUrl: 'https://www.reddit.com/comments/abc123/' };

function listing(post: Record<string, unknown>, children: unknown[] = []) {
  return [{ data: { children: [{ kind: 't3', data: { id: 'abc123', title: 'Title',
    author: 'testauthor', created_utc: 1_700_000_000, num_comments: 0, score: -2, ...post } }] } },
  { data: { children } }];
}

test('normalizes text, signed score, gallery order, outbound link, and bounded comments', () => {
  const roots = [{ kind: 't1', data: { id: 'c1', parent_id: 't3_abc123', body: 'First', author: 'alice',
    replies: { data: { children: [{ kind: 't1', data: { id: 'c2', parent_id: 't1_c1', body: '[deleted]', author: '[deleted]' } }] } } } }];
  const result = normalizeRedditListing(identity, listing({ selftext: 'Body', num_comments: 2,
    gallery_data: { items: [{ media_id: 'second' }, { media_id: 'first' }] },
    media_metadata: { first: { s: { u: 'https://i.redd.it/first.jpg', x: 10, y: 20 } },
      second: { s: { u: 'https://i.redd.it/second.jpg', x: 30, y: 40 } } },
    url: 'https://www.youtube.com/watch?v=abc123' }, roots));
  assert.equal(result.payload.content?.text, 'Title\n\nBody');
  assert.equal(result.payload.engagement?.score, -2);
  assert.deepEqual(result.payload.media?.map((entry) => entry.id), ['second', 'first']);
  assert.equal(result.payload.links?.[0]?.url, 'https://www.youtube.com/watch?v=abc123');
  assert.deepEqual(result.payload.comments?.items.map((entry) => [entry.id, entry.parentId]), [['c1', null], ['c2', 'c1']]);
  assert.equal(result.payload.comments?.items[1]?.author, undefined);
  assert.equal(result.processStatus, 'complete');
});

test('marks unresolved continuation as partial and rejects provider-shaped fields', () => {
  const result = normalizeRedditListing(identity, listing({ num_comments: 4 }, [
    { kind: 'more', data: { children: ['c3', 'c4'], parent_id: 't3_abc123' } },
  ]));
  assert.equal(result.processStatus, 'partial');
  assert.equal(result.payload.comments?.truncated, true);
  assert.equal(result.payload.processing?.issues[0]?.code, 'REDDIT_THREAD_TRUNCATED');
  assert.equal('gallery_data' in result.payload, false);
});

test('expands continuation at its declared position and keeps single image and native video distinct', () => {
  const comments = [
    { kind: 't1', data: { id: 'c1', body: 'Before' } },
    { kind: 'more', data: { children: ['c2'], parent_id: 't3_abc123' } },
    { kind: 't1', data: { id: 'c3', body: 'After' } },
  ];
  const image = normalizeRedditListing(identity, listing({ num_comments: 3,
    post_hint: 'image', url: 'https://i.redd.it/photo.jpg' }, comments),
  [{ kind: 't1', data: { id: 'c2', parent_id: 't3_abc123', body: 'Middle' } }]);
  assert.deepEqual(image.payload.comments?.items.map((entry) => entry.id), ['c1', 'c2', 'c3']);
  assert.equal(image.payload.media?.[0]?.sourceUrl, 'https://i.redd.it/photo.jpg');
  assert.equal(image.processStatus, 'complete');
  const video = normalizeRedditListing(identity, listing({
    secure_media: { reddit_video: { fallback_url: 'https://v.redd.it/clip/DASH_720.mp4', width: 720, height: 1280, duration: 12 } },
    preview: { images: [{ source: { url: 'https://preview.redd.it/thumb.jpg' } }] },
  }));
  assert.equal(video.payload.media?.[0]?.type, 'video');
  assert.equal(video.payload.media?.[0]?.thumbnailSourceUrl, 'https://preview.redd.it/thumb.jpg');
});

test('uses a partial public preview without OAuth and rejects off-domain redirects', async () => {
  const disabled = createRedditClient({ enabled: false }, async (url) => {
    assert.match(String(url), /\/oembed\?url=/);
    return Response.json({ provider_name: 'reddit', title: 'Public title', author_name: 'testauthor' });
  });
  const preview = await disabled.capture(identity.sourceUrl);
  assert.equal(preview.processStatus, 'partial');
  assert.equal(preview.payload.content?.text, 'Public title');
  assert.equal(preview.payload.author?.handle, 'u/testauthor');
  assert.equal(preview.payload.processing?.issues[0]?.code, 'REDDIT_PREVIEW_ONLY');
  assert.equal(preview.payload.media, undefined);
  assert.equal(preview.payload.comments, undefined);
  const client = createRedditClient({ enabled: true, clientId: 'id', clientSecret: 'secret', userAgent: 'test-app/1' }, async () =>
    new Response(null, { status: 302, headers: { location: 'https://evil.test/comments/abc123' } }));
  await assert.rejects(() => client.resolve('https://user:pass@reddit.com/comments/abc123'), { code: 'REDDIT_URL_INVALID' });
  await assert.rejects(() => client.resolve('https://www.reddit.com/r/example/s/SHAREtoken'), { code: 'REDDIT_URL_INVALID' });
});

test('caches OAuth and returns a canonical capture through mocked HTTP', async () => {
  let oauthCalls = 0;
  const client = createRedditClient({ enabled: true, clientId: 'id', clientSecret: 'secret', userAgent: 'test-app/1' }, async (url) => {
    const value = String(url);
    if (value.includes('access_token')) { oauthCalls += 1; return Response.json({ access_token: 'token', expires_in: 3600 }); }
    if (value.includes('/comments/')) return Response.json(listing({ num_comments: 0 }));
    throw new Error('Unexpected request');
  });
  const first = await client.capture(identity.sourceUrl);
  const second = await client.capture(identity.sourceUrl);
  assert.equal(first.processStatus, 'complete');
  assert.equal(second.identity.platformItemId, 'abc123');
  assert.equal(oauthCalls, 1);
});

test('capture route requires bearer auth and returns a partial preview without OAuth', async () => {
  const app = await buildApp({
    config: { host: '127.0.0.1', port: 3000, databaseUrl: 'postgresql://unused/unused',
      apiToken: 'a'.repeat(32), mediaRoot: '/tmp', maxImageBytes: 1024,
      mediaDownloadConcurrency: 1, reddit: { enabled: false } },
    db: {} as Database, logger: false,
    fetcher: async () => Response.json({ provider_name: 'reddit', title: 'Public title' }),
  });
  try {
    const body = { sourceUrl: identity.sourceUrl };
    const unauthorized = await app.inject({ method: 'POST', url: '/v1/reddit/capture', payload: body });
    assert.equal(unauthorized.statusCode, 401);
    const preview = await app.inject({ method: 'POST', url: '/v1/reddit/capture',
      headers: { authorization: `Bearer ${'a'.repeat(32)}` }, payload: body });
    assert.equal(preview.statusCode, 200);
    assert.equal(preview.json().processStatus, 'partial');
    assert.equal(preview.json().payload.content.text, 'Public title');
  } finally { await app.close(); }
});
