import assert from 'node:assert/strict';
import test from 'node:test';
import { createRedditClient } from '../src/capture/reddit/client.js';
import { normalizeRedditFeed } from '../src/capture/reddit/feed.js';
import { buildApp } from '../src/app.js';
import type { Database } from '../src/db.js';

const identity = { platform: 'reddit' as const, objectType: 'post' as const,
  platformItemId: 'abc123', sourceUrl: 'https://redd.it/abc123',
  canonicalUrl: 'https://www.reddit.com/comments/abc123/' };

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
  const client = createRedditClient(async (url) => {
    if (String(url).includes('/.rss')) return new Response(null, { status: 429 });
    assert.match(String(url), /\/oembed\?url=/);
    return Response.json({ provider_name: 'reddit', title: 'Public title', author_name: 'testauthor' });
  });
  const preview = await client.capture(identity.sourceUrl);
  assert.equal(preview.processStatus, 'partial');
  assert.equal(preview.payload.content?.text, 'Public title');
  assert.equal(preview.payload.author?.handle, 'u/testauthor');
  assert.equal(preview.payload.processing?.issues[0]?.code, 'REDDIT_FEED_RATE_LIMITED');
  assert.equal(preview.payload.media, undefined);
  assert.equal(preview.payload.comments, undefined);
  const redirectClient = createRedditClient(async () =>
    new Response(null, { status: 302, headers: { location: 'https://evil.test/comments/abc123' } }));
  await assert.rejects(() => redirectClient.resolve('https://user:pass@reddit.com/comments/abc123'), { code: 'REDDIT_URL_INVALID' });
  await assert.rejects(() => redirectClient.resolve('https://www.reddit.com/r/example/s/SHAREtoken'), { code: 'REDDIT_URL_INVALID' });
});

test('shares one feed request between duplicate posts and serializes distinct posts', async () => {
  let feedCalls = 0;
  let active = 0;
  let peak = 0;
  const client = createRedditClient(async (url) => {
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
  const client = createRedditClient(async (url) => {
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
  const client = createRedditClient(async (url) => {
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

test('capture route requires bearer auth and returns a partial public preview', async () => {
  const app = await buildApp({
    config: { host: '127.0.0.1', port: 3000, databaseUrl: 'postgresql://unused/unused',
      apiToken: 'a'.repeat(32), mediaRoot: '/tmp', maxImageBytes: 1024, maxVideoBytes: 1024,
      mediaDownloadConcurrency: 1 },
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
      apiToken: 'a'.repeat(32), mediaRoot: '/tmp', maxImageBytes: 1024, maxVideoBytes: 1024,
      mediaDownloadConcurrency: 1 },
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
