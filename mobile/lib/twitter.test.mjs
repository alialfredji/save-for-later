import assert from 'node:assert/strict';
import test from 'node:test';
import {
  identifyTwitterUrl,
  enrichTwitterUrl,
} from './capture/twitter/index.mjs';
import {
  buildManualCapture,
  isPendingCaptureItem,
  runCaptureEnrichment,
  retryCapturePayload,
} from './capture/pipeline.mjs';
import {
  canonicalPayloadFromExtraction,
  normalizeSavedItem,
} from './saved-item.mjs';

const url = 'https://twitter.com/creator/status/123?s=20';
const post = {
  id: '123',
  text: 'Useful text https://example.org/article',
  author: { name: 'Creator', screen_name: 'creator' },
  likes: 42,
  created_at: '2026-09-01T00:00:00Z',
  raw_text: {
    facets: [
      {
        type: 'url',
        original: 'https://t.co/abc',
        replacement: 'https://example.org/article',
      },
    ],
  },
  media: {
    all: [
      { type: 'photo', url: 'https://pbs.twimg.com/one.jpg' },
      {
        type: 'video',
        thumbnail_url: 'https://pbs.twimg.com/two.jpg',
        formats: [
          {
            url: 'https://video.twimg.com/high.mp4',
            bitrate: 3000,
            container: 'mp4',
          },
          {
            url: 'https://video.twimg.com/low.mp4',
            bitrate: 300,
            container: 'mp4',
          },
        ],
      },
    ],
  },
};
const fetchPost =
  (data = post) =>
  async (input) =>
    input.includes('syndication')
      ? Response.json({})
      : Response.json({ code: 200, tweet: data });

test('built-in t.co resolver enriches an X post anonymously and preserves the saved receipt', async () => {
  const shortUrl = 'https://t.co/short';
  const requests = [];
  const result = await runCaptureEnrichment(
    { payload: buildManualCapture(shortUrl) },
    async (item, changes) => ({ ...item, ...changes }),
    {
      fetch: async (input, options) => {
        requests.push(input);
        if (new URL(input).hostname === 't.co') {
          assert.equal(options.credentials, 'omit');
          assert.equal(options.redirect, 'manual');
          return new Response(null, {
            status: 302,
            headers: { location: 'https://x.com/creator/status/123?s=20' },
          });
        }
        return fetchPost()(input);
      },
    },
  );
  assert.equal(result.payload.capture.submitted_url, shortUrl);
  assert.equal(result.payload.identity.objectId, '123');
  assert.equal(result.payload.content.body, post.text);
  assert.equal(
    requests.filter((input) => new URL(input).hostname === 't.co').length,
    1,
  );
});

test('short-link resolver follows relative and trusted-host intermediate redirects', async () => {
  const requests = [];
  const redirects = new Map([
    ['https://t.co/first', '/second'],
    ['https://t.co/second', 'https://twitter.com/i/redirect'],
    ['https://twitter.com/i/redirect', 'https://x.com/creator/status/123'],
  ]);
  const result = await enrichTwitterUrl('https://t.co/first', {
    fetch: async (input, options) => {
      requests.push(input);
      if (redirects.has(input)) {
        assert.equal(options.redirect, 'manual');
        assert.equal(options.credentials, 'omit');
        return new Response(null, {
          status: 307,
          headers: { location: redirects.get(input) },
        });
      }
      return fetchPost()(input);
    },
  });
  assert.equal(result.identity.objectId, '123');
  assert.deepEqual(requests.slice(0, 3), [...redirects.keys()]);
});

test('short-link resolver rejects untrusted Location values before requesting them', async () => {
  for (const destination of [
    'https://example.com/article',
    'http://127.0.0.1/private',
    'https://x.com.evil.com/status/123',
    'https://name:secret@x.com/creator/status/123',
    'https://x.com:8080/creator/status/123',
    'https://fxtwitter.com/creator/status/123',
    'http://x.com/creator/status/123',
  ]) {
    const requests = [];
    await assert.rejects(
      enrichTwitterUrl('https://t.co/short', {
        fetch: async (input) => {
          requests.push(input);
          return new Response(null, {
            status: 302,
            headers: { location: destination },
          });
        },
      }),
      /unsupported destination/,
    );
    assert.deepEqual(requests, ['https://t.co/short']);
  }
});

test('short-link resolver caps loops and fails missing locations and stalled requests', async () => {
  let requests = 0;
  await assert.rejects(
    enrichTwitterUrl('https://t.co/loop', {
      fetch: async () => {
        requests += 1;
        return new Response(null, {
          status: 302,
          headers: { location: '/loop' },
        });
      },
    }),
    /redirect limit/,
  );
  assert.equal(requests, 6);
  await assert.rejects(
    enrichTwitterUrl('https://t.co/missing', {
      fetch: async () => new Response(null, { status: 302 }),
    }),
    /missing a Location/,
  );
  await assert.rejects(
    enrichTwitterUrl('https://t.co/stalled', {
      timeoutMs: 5,
      fetch: async (input, options) =>
        new Promise((resolve, reject) =>
          options.signal.addEventListener(
            'abort',
            () => reject(new Error('aborted')),
            { once: true },
          ),
        ),
    }),
    /aborted/,
  );
});

test('injected short-link resolvers remain supported but their destinations are validated', async () => {
  const result = await enrichTwitterUrl('https://t.co/short', {
    resolvePublicUrl: async () => 'https://twitter.com/creator/status/123',
    fetch: fetchPost(),
  });
  assert.equal(result.identity.objectId, '123');
  let requests = 0;
  await assert.rejects(
    enrichTwitterUrl('https://t.co/short', {
      resolvePublicUrl: async () => 'https://example.com/article',
      fetch: async () => {
        requests += 1;
        return Response.json({});
      },
    }),
    /did not resolve/,
  );
  assert.equal(requests, 0);
});

test('normalizes X and Twitter URL forms while retaining article/profile identity', () => {
  for (const value of [
    url,
    'https://mobile.x.com/creator/status/123/video/1?t=tracking',
    'https://www.twitter.com/creator/statuses/123/photo/2',
  ])
    assert.equal(
      identifyTwitterUrl(value).canonicalUrl,
      'https://x.com/creator/status/123',
    );
  assert.equal(
    identifyTwitterUrl('https://x.com/i/web/status/123').objectId,
    '123',
  );
  assert.equal(
    identifyTwitterUrl('https://x.com/i/article/456').objectType,
    'article',
  );
  assert.equal(
    identifyTwitterUrl('https://x.com/creator').objectType,
    'profile',
  );
  assert.equal(
    identifyTwitterUrl('https://x.com/i/spaces/abc').objectType,
    'space',
  );
  assert.equal(identifyTwitterUrl('https://t.co/abc').objectType, 'redirect');
  for (const value of [
    'https://x.com.evil.test/creator/status/123',
    'https://secret@x.com/creator',
    'file://x.com/creator',
    'https://x.com:9000/creator',
  ])
    assert.equal(identifyTwitterUrl(value), null);
});
test('captures ordered photos/video, lowest bitrate, stats and link evidence without fetching arbitrary destinations', async () => {
  const requests = [];
  const result = await enrichTwitterUrl(url, {
    fetch: async (input) => {
      requests.push(input);
      return fetchPost()(input);
    },
  });
  assert.equal(result.content.body, post.text);
  assert.equal(result.content.stats.likes, 42);
  assert.deepEqual(
    result.media.map(({ kind, position }) => ({ kind, position })),
    [
      { kind: 'image', position: 0 },
      { kind: 'video', position: 1 },
    ],
  );
  assert.equal(result.media[1].remoteUrl, 'https://video.twimg.com/low.mp4');
  assert.equal(result.media[1].thumbnailUrl, 'https://pbs.twimg.com/two.jpg');
  assert.equal(result.transcript.state, 'unavailable');
  assert.equal(result.relatedItems[0].relation.originalUrl, 'https://t.co/abc');
  assert.equal(result.relatedItems[0].state, 'partial');
  assert.ok(
    requests.every((entry) =>
      /syndication\.twimg\.com|api\.fxtwitter\.com/.test(
        new URL(entry).hostname,
      ),
    ),
  );
});
test('captures quoted native article as a distinct full-body child', async () => {
  const quote = {
    id: '456',
    text: 'https://x.com/i/article/789',
    author: post.author,
    article: {
      id: '789',
      title: 'Article title',
      preview_text: 'Preview',
      content: {
        blocks: [
          { text: 'First paragraph' },
          { type: 'atomic', entityRanges: [{ key: 0 }] },
          { text: 'Second paragraph' },
        ],
        entityMap: {
          0: {
            value: { data: { markdown: 'Code example' }, type: 'MARKDOWN' },
          },
          1: {
            value: {
              data: { url: 'https://example.org/reference' },
              type: 'LINK',
            },
          },
        },
      },
      cover_media: {
        media_info: { original_img_url: 'https://pbs.twimg.com/cover.jpg' },
      },
      media_entities: [
        {
          media_info: { original_img_url: 'https://pbs.twimg.com/inline.jpg' },
        },
      ],
    },
  };
  const result = await enrichTwitterUrl(url, {
    fetch: fetchPost({ ...post, quote }),
  });
  const child = result.relatedItems.find(
    (entry) => entry.identity?.objectType === 'post',
  );
  assert.equal(child.identity.objectId, '456');
  assert.equal(child.relatedItems[0].identity.objectType, 'article');
  assert.equal(
    child.relatedItems[0].content.body,
    'First paragraph\n\nCode example\n\nSecond paragraph',
  );
  assert.equal(child.relatedItems.length, 1);
  assert.equal(child.relatedItems[0].state, 'complete');
  const payload = canonicalPayloadFromExtraction(result);
  assert.equal(payload.articles[0].url, 'https://x.com/i/article/789');
  assert.equal(payload.articles[0].sourcePostUrl, child.identity.canonicalUrl);
  assert.equal(payload.articles[0].text.includes('Code example'), true);
  assert.equal(payload.articles[0].media.length, 2);
  assert.deepEqual(payload.articles[0].links, [
    'https://example.org/reference',
  ]);
  assert.equal(
    payload.links.some((link) => link.url === payload.articles[0].url),
    true,
  );
  assert.equal(payload.engagement.likes, 42);
});
test('safe injected linked extractor can enrich child independently and preserve failure context', async () => {
  const result = await enrichTwitterUrl(url, {
    fetch: fetchPost(),
    enrichLinkedUrl: async () => ({
      content: { title: 'Article', body: 'Full text' },
    }),
  });
  assert.equal(result.relatedItems[0].state, 'complete');
  assert.equal(result.relatedItems[0].content.body, 'Full text');
  const failed = await enrichTwitterUrl(url, {
    fetch: fetchPost(),
    enrichLinkedUrl: async () => {
      throw new Error('Unavailable');
    },
  });
  assert.equal(failed.relatedItems[0].state, 'failed');
  assert.equal(failed.content.body, post.text);
});
test('uses public syndication if third party is unavailable or disabled', async () => {
  const result = await enrichTwitterUrl(url, {
    allowThirdParty: false,
    fetch: async (input) => {
      assert.ok(input.includes('syndication'));
      return Response.json({
        id_str: '123',
        text: 'Public text',
        user: { screen_name: 'creator', name: 'Creator' },
        favorite_count: 4,
      });
    },
  });
  assert.equal(result.content.stats.likes, 4);
  assert.equal(result.extractor.thirdParty, null);
});
test('sanitizes raw secrets and rejects untrusted media URLs', async () => {
  const result = await enrichTwitterUrl(url, {
    fetch: fetchPost({
      ...post,
      authorization: 'Bearer secret',
      nested: {
        session_token: 'secret',
        url: 'https://example.org/?access_token=secret',
      },
      media: { all: [{ type: 'photo', url: 'https://127.0.0.1/image.jpg' }] },
    }),
  });
  assert.equal(result.media.length, 0);
  assert.ok(!JSON.stringify(result.content.raw).includes('secret'));
});
test('profile capture keeps public bio and statistics', async () => {
  const result = await enrichTwitterUrl('https://x.com/creator', {
    fetch: async () =>
      Response.json({
        user: { name: 'Creator', description: 'Bio', followers: 7 },
      }),
  });
  assert.equal(result.content.body, 'Bio');
  assert.equal(result.content.stats.followers, 7);
  assert.equal(result.transcript.state, 'not_applicable');
});
test('short-link resolver rejects unresolved pages and unexpected response hosts', async () => {
  await assert.rejects(
    enrichTwitterUrl('https://t.co/abc', {
      fetch: async () => new Response('Short-link page'),
    }),
    /did not resolve/,
  );
  let requests = 0;
  await assert.rejects(
    enrichTwitterUrl('https://t.co/abc', {
      fetch: async () => {
        requests += 1;
        return { url: 'https://example.com/article', ok: true, status: 200 };
      },
    }),
    /unsupported response host/,
  );
  assert.equal(requests, 1);
});
test('repeated captures preserve receipt and related children through pipeline', async () => {
  for (let n = 0; n < 2; n++) {
    const payload = buildManualCapture(url);
    assert.equal(payload.capture.submitted_url, url);
    assert.equal(payload.transcript.state, 'pending');
    assert.ok(isPendingCaptureItem({ payload }));
    const states = [];
    const result = await runCaptureEnrichment(
      { id: n, payload },
      async (current, patch) => {
        states.push(patch.payload.jobs.enrichment.state);
        return { ...current, ...patch };
      },
      { fetch: fetchPost() },
    );
    assert.deepEqual(states, ['running', 'complete']);
    assert.ok(result.payload.related_items.length);
    assert.equal(result.payload.capture.submitted_url, url);
    assert.equal(
      retryCapturePayload(result.payload).jobs.enrichment.state,
      'pending',
    );
  }
});
test('unavailable posts persist failed enrichment without losing receipt', async () => {
  const payload = buildManualCapture(url);
  let saved;
  await assert.rejects(
    runCaptureEnrichment(
      { payload },
      async (current, patch) => (saved = { ...current, ...patch }),
      { fetch: async () => new Response('', { status: 404 }) },
    ),
    /unavailable/,
  );
  assert.equal(saved.payload.jobs.enrichment.state, 'failed');
  assert.equal(saved.payload.capture.submitted_url, url);
});

test('tombstoned X posts retain public error JSON for inspection', async () => {
  const item = normalizeSavedItem({ payload: buildManualCapture(url) });
  let saved = item;
  await assert.rejects(
    runCaptureEnrichment(
      item,
      async (current, patch) => (saved = { ...current, ...patch }),
      {
        fetch: async (input) =>
          String(input).includes('fxtwitter')
            ? Response.json(
                { code: 404, message: 'NOT_FOUND', tweet: null },
                { status: 404 },
              )
            : Response.json({ __typename: 'TweetTombstone' }),
      },
    ),
    /unavailable/,
  );
  assert.equal(saved.processStatus, 'failed');
  assert.equal(
    saved._rawExtraction.data.sources.publicSyndication.__typename,
    'TweetTombstone',
  );
  assert.equal(saved._rawExtraction.data.sources.fxtwitterPublicApi.code, 404);
});
