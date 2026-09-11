import assert from 'node:assert/strict';
import test from 'node:test';
import { identifyTikTokUrl, enrichTikTokUrl } from './capture/tiktok/index.mjs';
import {
  buildManualCapture,
  isPendingCaptureItem,
  runCaptureEnrichment,
  retryCapturePayload,
} from './capture/pipeline.mjs';

const url = 'https://www.tiktok.com/@creator/video/123?is_from_webapp=1';
const item = {
  id: '123',
  desc: 'Caption https://example.com/article',
  author: { uniqueId: 'creator', nickname: 'Creator' },
  createTime: '1700000000',
  stats: { playCount: 42 },
  video: {
    playAddr: 'https://v.tiktokcdn.com/video.mp4',
    cover: 'https://p.tiktokcdn.com/cover.jpg',
    duration: 4,
    subtitleInfos: [
      {
        Url: 'https://v.tiktokcdn.com/caption.vtt',
        LanguageCodeName: 'eng-US',
      },
    ],
  },
};
function mockFetch(data = item) {
  return async (input) => {
    if (input.includes('caption.vtt'))
      return new Response(
        'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nHello world',
      );
    if (input.includes('/oembed'))
      return Response.json({
        title: 'Fallback caption',
        author_name: 'Creator',
      });
    return new Response(
      `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">${JSON.stringify({ __DEFAULT_SCOPE__: { 'webapp.video-detail': { itemInfo: { itemStruct: data } } } })}</script>`,
    );
  };
}
test('normalizes TikTok content forms and rejects deceptive URLs', () => {
  assert.equal(
    identifyTikTokUrl(url).canonicalUrl,
    'https://www.tiktok.com/@creator/video/123',
  );
  for (const [path, type] of [
    ['@creator/photo/123', 'photo'],
    ['@creator', 'profile'],
    ['@creator/live', 'live'],
    ['embed/v2/123', 'video'],
    ['player/v1/123', 'video'],
    ['share/video/123', 'video'],
    ['t/ABC/', 'redirect'],
    ['music/sound-123', 'music'],
    ['tag/cooking', 'tag'],
  ])
    assert.equal(
      identifyTikTokUrl(`https://www.tiktok.com/${path}`).objectType,
      type,
    );
  assert.equal(
    identifyTikTokUrl('https://vm.tiktok.com/ABC/').objectType,
    'redirect',
  );
  for (const value of [
    'https://tiktok.com.evil.test/a',
    'file://tiktok.com/a',
    'https://user:secret@tiktok.com/a',
    'https://tiktok.com:123/a',
  ])
    assert.equal(identifyTikTokUrl(value), null);
});
test('extracts context, public media, statistics, timestamps and subtitles', async () => {
  const result = await enrichTikTokUrl(url, { fetch: mockFetch() });
  assert.equal(result.content.body, item.desc);
  assert.equal(result.content.author, 'Creator');
  assert.equal(result.content.stats.playCount, 42);
  assert.equal(result.content.publishedAt, '2023-11-14T22:13:20.000Z');
  assert.equal(result.media[0].type, 'video');
  assert.equal(result.media[0].kind, 'video');
  assert.equal(result.media[0].position, 0);
  assert.equal(result.transcript.text, 'Hello world');
  assert.equal(result.relations[0].canonicalUrl, 'https://example.com/article');
  assert.equal(result.content.raw.item.id, '123');
});
test('retains ordered photos and marks their transcript inapplicable', async () => {
  const images = [1, 2, 3].map((n) => ({
    imageURL: { urlList: [`https://p.tiktokcdn.com/${n}.jpg`] },
  }));
  const result = await enrichTikTokUrl(url.replace('/video/', '/photo/'), {
    fetch: mockFetch({ ...item, video: undefined, imagePost: { images } }),
  });
  assert.deepEqual(
    result.media.map((m) => m.remoteUrl),
    images.map((i) => i.imageURL.urlList[0]),
  );
  assert.equal(result.transcript.state, 'not_applicable');
});
test('oEmbed fallback retains useful metadata when HTML is blocked', async () => {
  const result = await enrichTikTokUrl(url, {
    fetch: async (input) =>
      input.includes('oembed')
        ? Response.json({
            title: 'Public caption',
            author_name: 'Public creator',
          })
        : new Response('', { status: 403 }),
  });
  assert.equal(result.content.title, 'Public caption');
  assert.equal(result.transcript.state, 'unavailable');
  assert.ok(result.warnings.length);
});

test('extracts public embed data with ordered carousel images', async () => {
  const data = {
    itemInfos: { id: '123', text: 'Photo caption', diggCount: 4 },
    authorInfos: { uniqueId: 'creator', nickName: 'Creator' },
    imagePostInfo: {
      displayImages: [
        { urlList: ['https://p.tiktokcdn.com/1.jpg'] },
        { urlList: ['https://p.tiktokcdn.com/2.jpg'] },
      ],
    },
  };
  const result = await enrichTikTokUrl(url, {
    fetch: async (input) =>
      input.includes('/embed/')
        ? new Response(
            `<script id="__FRONTITY_CONNECT_STATE__">${JSON.stringify({ source: { data: { '/embed/v2/123': { videoData: data } } } })}</script>`,
          )
        : new Response('{}'),
  });
  assert.equal(result.identity.objectType, 'photo');
  assert.equal(result.content.author, 'Creator');
  assert.equal(result.content.stats.likes, 4);
  assert.deepEqual(
    result.media.map((entry) => entry.remoteUrl),
    ['https://p.tiktokcdn.com/1.jpg', 'https://p.tiktokcdn.com/2.jpg'],
  );
});
test('rejects unavailable pages without claiming completed enrichment', async () => {
  await assert.rejects(
    enrichTikTokUrl(url, {
      fetch: async () => new Response('<title>TikTok - Make Your Day</title>'),
    }),
    /unavailable/,
  );
});
test('resolves a shared short URL and refuses an external final URL', async () => {
  const fetch = mockFetch();
  const redirected = async (input, options) =>
    input.includes('vm.tiktok')
      ? new Response(null, { status: 302, headers: { location: url } })
      : fetch(input, options);
  assert.equal(
    (await enrichTikTokUrl('https://vm.tiktok.com/ABC/', { fetch: redirected }))
      .identity.objectId,
    '123',
  );
  await assert.rejects(
    enrichTikTokUrl('https://vm.tiktok.com/ABC/', {
      fetch: async () => ({ ok: true, url: 'https://example.com' }),
    }),
    /redirect/,
  );
});
test('removes credential-like fields from nested debug source data', async () => {
  const result = await enrichTikTokUrl(url, {
    fetch: mockFetch({
      ...item,
      token: 'secret',
      author: { ...item.author, secUid: 'tracking' },
      extra: { session: 'private', useful: 1 },
    }),
  });
  assert.equal(result.content.raw.item.token, undefined);
  assert.equal(result.content.raw.item.author.secUid, undefined);
  assert.deepEqual(result.content.raw.item.extra, { useful: 1 });
});
test('manual receipt starts pending and repeated saves enrich independently', async () => {
  for (let index = 0; index < 2; index++) {
    const payload = buildManualCapture(url);
    assert.equal(payload.capture.submitted_url, url);
    assert.equal(payload.jobs.enrichment.state, 'pending');
    const saved = { id: `saved-${index}`, payload };
    assert.ok(isPendingCaptureItem(saved));
    const states = [];
    const result = await runCaptureEnrichment(
      saved,
      async (current, patch) => {
        states.push(patch.payload.jobs.enrichment.state);
        return { ...current, ...patch };
      },
      { fetch: mockFetch() },
    );
    assert.deepEqual(states, ['running', 'complete']);
    assert.equal(result.payload.capture.submitted_url, url);
    assert.equal(
      retryCapturePayload(result.payload).jobs.enrichment.state,
      'pending',
    );
  }
});
test('failed enrichment persists failure while preserving immutable receipt', async () => {
  const payload = buildManualCapture(url);
  let saved;
  await assert.rejects(
    runCaptureEnrichment(
      { payload },
      async (current, patch) => (saved = { ...current, ...patch }),
      {
        fetch: async () => {
          throw new Error('offline');
        },
      },
    ),
  );
  assert.equal(saved.payload.jobs.enrichment.state, 'failed');
  assert.equal(saved.payload.capture.submitted_url, url);
});
