import assert from 'node:assert/strict';
import test from 'node:test';
import { createRedditClient } from '../src/capture/reddit/client.js';
import { normalizeRedditListing } from '../src/capture/reddit/extract.js';
import { normalizeRedditFeed } from '../src/capture/reddit/feed.js';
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

test('normalizes an Atom feed post body, preview image, outbound video, and comments', () => {
  const xml = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
    <entry><id>t3_abc123</id><title>Post title</title><published>2026-09-01T12:00:00Z</published>
      <author><name>/u/poster</name></author>
      <link href="https://www.reddit.com/r/test/comments/abc123/post_title/"/>
      <content type="html">&lt;table&gt;&lt;tr&gt;&lt;td&gt;&lt;img src="https://preview.redd.it/cover.jpg"/&gt;&lt;/td&gt;
        &lt;td&gt;&lt;div class="md"&gt;&lt;p&gt;Post body.&lt;/p&gt;&lt;/div&gt;
        &lt;a href="https://www.youtube.com/watch?v=abc123"&gt;[link]&lt;/a&gt;&lt;/td&gt;&lt;/tr&gt;&lt;/table&gt;</content>
    </entry>
    <entry><id>t1_c1</id><title>Reply</title><author><name>/u/replier</name></author>
      <content type="html">&lt;div class="md"&gt;&lt;p&gt;First comment.&lt;/p&gt;&lt;/div&gt;</content>
    </entry></feed>`;
  const result = normalizeRedditFeed(identity, xml);
  assert.equal(result.payload.content?.text, 'Post title\n\nPost body.');
  assert.equal(result.payload.author?.handle, 'u/poster');
  assert.equal(result.payload.media?.[0]?.sourceUrl, 'https://preview.redd.it/cover.jpg');
  assert.equal(result.payload.links?.[0]?.url, 'https://www.youtube.com/watch?v=abc123');
  assert.equal(result.payload.comments?.items[0]?.text, 'First comment.');
  assert.equal(result.payload.comments?.items[0]?.author?.handle, 'u/replier');
  assert.equal(result.payload.comments?.truncated, true);
  assert.equal(result.processStatus, 'partial');
});

test('explains a rate-limited public preview and rejects off-domain redirects', async () => {
  const disabled = createRedditClient({ enabled: false }, async (url) => {
    if (String(url).includes('/.rss')) return new Response(null, { status: 429 });
    assert.match(String(url), /\/oembed\?url=/);
    return Response.json({ provider_name: 'reddit', title: 'Public title', author_name: 'testauthor' });
  });
  const preview = await disabled.capture(identity.sourceUrl);
  assert.equal(preview.processStatus, 'partial');
  assert.equal(preview.payload.content?.text, 'Public title');
  assert.equal(preview.payload.author?.handle, 'u/testauthor');
  assert.equal(preview.payload.processing?.issues[0]?.code, 'REDDIT_FEED_RATE_LIMITED');
  assert.equal(preview.payload.media, undefined);
  assert.equal(preview.payload.comments, undefined);
  const client = createRedditClient({ enabled: true, clientId: 'id', clientSecret: 'secret', userAgent: 'test-app/1' }, async () =>
    new Response(null, { status: 302, headers: { location: 'https://evil.test/comments/abc123' } }));
  await assert.rejects(() => client.resolve('https://user:pass@reddit.com/comments/abc123'), { code: 'REDDIT_URL_INVALID' });
  await assert.rejects(() => client.resolve('https://www.reddit.com/r/example/s/SHAREtoken'), { code: 'REDDIT_URL_INVALID' });
});

test('shares one feed request between duplicate posts and serializes distinct posts', async () => {
  let feedCalls = 0;
  let active = 0;
  let peak = 0;
  const client = createRedditClient({ enabled: false }, async (url) => {
    const id = String(url).match(/\/comments\/(\w+)\//)?.[1];
    assert.ok(id);
    active += 1;
    peak = Math.max(peak, active);
    feedCalls += 1;
    await new Promise((done) => setTimeout(done, 20));
    active -= 1;
    const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>t3_${id}</id><title>Post ${id}</title>` +
      '<content type="html">&lt;div class="md"&gt;&lt;p&gt;Body&lt;/p&gt;&lt;/div&gt;</content></entry></feed>';
    return new Response(xml, { headers: { 'content-type': 'application/atom+xml' } });
  });
  const duplicateUrl = 'https://www.reddit.com/r/example/comments/abc123/title/';
  const [first, duplicate, other] = await Promise.all([
    client.capture(identity.sourceUrl), client.capture(duplicateUrl),
    client.capture('https://redd.it/def456'),
  ]);
  assert.equal(feedCalls, 2);
  assert.equal(peak, 1);
  assert.equal(first.identity.sourceUrl, identity.sourceUrl);
  assert.equal(duplicate.identity.sourceUrl, duplicateUrl);
  assert.equal(other.identity.platformItemId, 'def456');
  await client.capture(duplicateUrl);
  assert.equal(feedCalls, 2);
});

test('paces distinct feed requests using Reddit rate-limit reset headers', async () => {
  const started: number[] = [];
  const client = createRedditClient({ enabled: false }, async (url) => {
    started.push(Date.now());
    const id = String(url).match(/\/comments\/(\w+)\//)?.[1];
    return new Response(`<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>t3_${id}</id>` +
      `<title>Post ${id}</title></entry></feed>`, { headers: {
      'content-type': 'application/atom+xml', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '0.001',
    } });
  });
  await Promise.all([client.capture('https://redd.it/abc123'), client.capture('https://redd.it/def456')]);
  assert.equal(started.length, 2);
  assert.ok(started[1]! - started[0]! >= 1400);
});

test('retries a throttled feed before falling back to a preview', async () => {
  let feedCalls = 0;
  const client = createRedditClient({ enabled: false }, async (url) => {
    if (String(url).includes('/.rss')) {
      feedCalls += 1;
      if (feedCalls === 1) return new Response(null, { status: 429 });
      return new Response('<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>t3_abc123</id>' +
        '<title>Recovered post</title><content type="html">&lt;div class="md"&gt;Body&lt;/div&gt;</content>' +
        '</entry></feed>', { headers: { 'content-type': 'application/atom+xml' } });
    }
    throw new Error('oEmbed should not be needed');
  });
  const result = await client.capture(identity.sourceUrl);
  assert.equal(feedCalls, 2);
  assert.equal(result.payload.content?.text, 'Recovered post\n\nBody');
  assert.equal(result.payload.processing?.issues[0]?.code, 'REDDIT_FEED_THREAD_PARTIAL');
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

test('accepts a burst of eight distinct Reddit links through the capture route', async () => {
  const app = await buildApp({
    config: { host: '127.0.0.1', port: 3000, databaseUrl: 'postgresql://unused/unused',
      apiToken: 'a'.repeat(32), mediaRoot: '/tmp', maxImageBytes: 1024,
      mediaDownloadConcurrency: 1, reddit: { enabled: false } },
    db: {} as Database, logger: false,
    fetcher: async (url) => {
      const id = String(url).match(/\/comments\/(\w+)\//)?.[1];
      if (!id) throw new Error('Unexpected URL');
      return new Response(`<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>t3_${id}</id>` +
        `<title>Post ${id}</title><content type="html">&lt;p&gt;Body&lt;/p&gt;</content></entry></feed>`,
      { headers: { 'content-type': 'application/atom+xml' } });
    },
  });
  try {
    const replies = await Promise.all(Array.from({ length: 8 }, (_, index) => app.inject({
      method: 'POST', url: '/v1/reddit/capture',
      headers: { authorization: `Bearer ${'a'.repeat(32)}` },
      payload: { sourceUrl: `https://redd.it/abc12${index}` },
    })));
    assert.deepEqual(replies.map((reply) => reply.statusCode), Array(8).fill(200));
  } finally { await app.close(); }
});
