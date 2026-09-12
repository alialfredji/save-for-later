import assert from 'node:assert/strict';
import test from 'node:test';
import {
  identifyInstagramUrl,
  parseInstagramPage,
  enrichInstagramUrl,
} from './capture/instagram/index.mjs';
import {
  buildManualCapture,
  isPendingCaptureItem,
  runCaptureEnrichment,
  retryCapturePayload,
} from './capture/pipeline.mjs';
import { buildShareCapture } from './share-capture.js';

const fixture = (post) =>
  `<script type="application/json">${JSON.stringify({ data: { post } })}</script>`;
const post = {
  code: 'abc',
  caption: { text: 'Useful caption https://example.com/article' },
  user: { username: 'creator', full_name: 'Creator' },
  taken_at: 1700000000,
  like_count: 0,
  comment_count: 2,
  carousel_media: [
    {
      pk: '1',
      image_versions2: {
        candidates: [{ url: 'https://cdn.example.com/1.jpg' }],
      },
      accessibility_caption: 'First image',
    },
    {
      pk: '2',
      video_versions: [{ url: 'https://cdn.example.com/2.mp4' }],
      image_versions2: {
        candidates: [{ url: 'https://cdn.example.com/2.jpg' }],
      },
    },
  ],
};
const url = 'https://www.instagram.com/p/abc/?igsh=tracking';
const response = (html) =>
  new Response(html, { headers: { 'content-type': 'text/html' } });

test('normalizes all Instagram URL families without losing identifiers or slide position', () => {
  for (const [path, type] of [
    ['p/abc', 'post'],
    ['creator/reel/abc', 'reel'],
    ['tv/abc', 'video'],
    ['reels/abc', 'reel'],
    ['stories/creator/123', 'story'],
    ['stories/highlights/123', 'highlight'],
    ['creator', 'profile'],
    ['share/abc', 'share'],
    ['_u/creator', 'share'],
    ['reels/audio/123', 'audio'],
    ['explore/tags/cats', 'hashtag'],
    ['explore/locations/123', 'location'],
    ['channel/abc', 'channel'],
    ['creator/live/123', 'live'],
  ]) {
    const id = identifyInstagramUrl(
      `http://instagram.com/${path}?utm_source=test&igsh=private&stkn=secret&img_index=2#fragment`,
    );
    assert.equal(id.objectType, type, path);
    assert.equal(id.canonicalUrl.includes('private'), false);
    assert.equal(id.canonicalUrl.includes('img_index=2'), true);
  }
  assert.equal(
    identifyInstagramUrl('https://instagr.am/p/abc').canonicalUrl,
    'https://www.instagram.com/p/abc/',
  );
  assert.equal(
    identifyInstagramUrl('https://ig.me/m/creator').objectType,
    'share',
  );
  for (const bad of [
    'file:///p/abc',
    'https://instagram.com.evil.com/p/abc',
    'https://name:pass@instagram.com/p/abc',
  ])
    assert.equal(identifyInstagramUrl(bad), null);
});

test('extracts ordered mixed carousel, full caption, account, statistics and public provenance', () => {
  const parsed = parseInstagramPage(fixture(post), identifyInstagramUrl(url));
  assert.equal(parsed.content.body, post.caption.text);
  assert.equal(parsed.content.author, 'Creator');
  assert.equal(parsed.content.stats.likes, 0);
  assert.equal(parsed.content.publishedAt, '2023-11-14T22:13:20.000Z');
  assert.deepEqual(
    parsed.media.map((m) => [m.kind, m.position, m.id]),
    [
      ['image', 0, '1'],
      ['video', 1, '2'],
    ],
  );
  assert.equal(parsed.media[1].thumbnailUrl, 'https://cdn.example.com/2.jpg');
  assert.equal(parsed.relations[0].canonicalUrl, 'https://example.com/article');
  assert.equal(parsed.transcript.state, 'unavailable');
});

test('prefers the post caption over legacy caption edges', () => {
  const parsed = parseInstagramPage(
    fixture({
      ...post,
      edge_media_to_caption: { edges: [{ node: { text: 'Old preview' } }] },
    }),
    identifyInstagramUrl(url),
  );
  assert.equal(parsed.content.body, post.caption.text);
});

test('retains richer media node over later lightweight recommendation references', () => {
  const rich = { ...post, organic_tracking_token: 'NEVER_SAVE_ME' };
  const parsed = parseInstagramPage(
    fixture([rich, { code: 'abc', caption: { text: 'teaser' } }]),
    identifyInstagramUrl(url),
  );
  assert.equal(parsed.media.length, 2);
  assert.equal(JSON.stringify(parsed).includes('NEVER_SAVE_ME'), false);
});

test('reads Open Graph entities, JSON-LD transcript and escaped embed media without executing scripts', () => {
  const html = `<meta content='A &amp; B' property='og:title'><script type="application/ld+json">${JSON.stringify({ '@type': 'VideoObject', name: 'Video', transcript: 'Spoken words', contentUrl: 'https://cdn.example.com/video.mp4' })}</script>`;
  const parsed = parseInstagramPage(html, identifyInstagramUrl(url));
  assert.equal(parsed.transcript.text, 'Spoken words');
  assert.equal(parsed.media[0].kind, 'video');
  assert.equal(parsed.raw.metadata['og:title'], 'A & B');
});

test('resolves shares with bounded anonymous same-platform redirects and embed fallback', async () => {
  const calls = [];
  const result = await enrichInstagramUrl(
    'https://www.instagram.com/share/token/',
    {
      fetchImpl: async (target, options) => {
        calls.push(target);
        assert.equal(options.credentials, 'omit');
        assert.equal(options.redirect, 'manual');
        if (target.includes('/share/'))
          return new Response(null, {
            status: 302,
            headers: { location: '/p/abc/' },
          });
        return response(
          target.includes('embed') ? fixture(post) : '<title>Instagram</title>',
        );
      },
    },
  );
  assert.equal(result.identity.objectId, 'abc');
  assert.equal(result.media.length, 2);
  assert.equal(calls.length, 3);
});

test('rejects outside-host redirects, login-only pages, and excessive responses', async () => {
  let calls = 0;
  await assert.rejects(
    enrichInstagramUrl('https://ig.me/m/creator', {
      fetchImpl: async () => {
        calls += 1;
        return new Response(null, {
          status: 302,
          headers: { location: 'http://127.0.0.1/secret' },
        });
      },
    }),
    /outside supported/,
  );
  assert.equal(calls, 1);
  await assert.rejects(
    enrichInstagramUrl(url, {
      fetchImpl: async () =>
        response('<meta property="og:title" content="Instagram">'),
    }),
    /did not expose public content/,
  );
  await assert.rejects(
    enrichInstagramUrl(url, {
      fetchImpl: async () =>
        new Response('', { headers: { 'content-length': '99999999' } }),
    }),
    /capture limit/,
  );
});

test('manual and repeated shared captures persist pending before enrichment and retain receipt', async () => {
  for (const payload of [
    buildManualCapture(url),
    ...Array.from({ length: 2 }, () =>
      buildShareCapture({
        sharedPayloads: [{ value: url }],
        resolvedSharedPayloads: [],
      }),
    ),
  ]) {
    assert.equal(payload.identity.platform, 'instagram');
    assert.equal(payload.jobs.enrichment.state, 'pending');
    const receipt = payload.capture;
    let saved = { id: 'local', payload };
    const states = [];
    assert.equal(isPendingCaptureItem(saved), true);
    await runCaptureEnrichment(
      saved,
      async (item, changes) => {
        states.push(changes.payload.jobs.enrichment.state);
        saved = { ...item, ...changes };
        return saved;
      },
      { fetchImpl: async () => response(fixture(post)) },
    );
    assert.deepEqual(states, ['running', 'complete']);
    assert.deepEqual(saved.payload.capture, receipt);
    assert.equal(saved.payload.content.author, 'Creator');
  }
});

test('failed Instagram enrichment keeps receipt and is retryable', async () => {
  let saved = { payload: buildManualCapture(url) };
  await assert.rejects(
    runCaptureEnrichment(
      saved,
      async (item, changes) => {
        saved = { ...item, ...changes };
        return saved;
      },
      { fetchImpl: async () => new Response('', { status: 429 }) },
    ),
    /429/,
  );
  assert.equal(saved.payload.jobs.enrichment.state, 'failed');
  assert.equal(saved.payload.capture.submitted_url, url);
  assert.equal(
    retryCapturePayload(saved.payload).jobs.enrichment.state,
    'pending',
  );
});

test('ignores generic login metadata and refuses local media targets', () => {
  const identity = identifyInstagramUrl(url);
  assert.equal(
    parseInstagramPage(
      '<meta property="og:title" content="Instagram"><meta property="og:description" content="Create an account or log in to Instagram">',
      identity,
    ).useful,
    false,
  );
  const parsed = parseInstagramPage(
    '<meta property="og:title" content="A post"><meta property="og:image" content="http://127.0.0.1/private">',
    identity,
  );
  assert.deepEqual(parsed.media, []);
});
