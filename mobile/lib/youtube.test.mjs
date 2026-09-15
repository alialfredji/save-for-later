import assert from 'node:assert/strict';
import test from 'node:test';

import {
  enrichYouTubeUrl,
  identifyYouTubeUrl,
} from './capture/youtube/index.mjs';
import {
  buildManualYouTubeCapture,
  isPendingCaptureItem,
  prepareCapturePayload,
  runCaptureEnrichment,
} from './capture/pipeline.mjs';

test('builds an inspectable capture when a YouTube URL is pasted manually', () => {
  const payload = buildManualYouTubeCapture(
    'https://www.youtube.com/shorts/video123?si=tracking',
  );

  assert.equal(payload.capture.method, 'manual_url');
  assert.equal(payload.capture.submitted_url.includes('?si=tracking'), true);
  assert.equal(payload.identity.objectType, 'short');
  assert.equal(payload.identity.canonicalUrl.includes('?si='), false);
  assert.equal(payload.jobs.enrichment.state, 'pending');
});

const videoCases = [
  ['https://www.youtube.com/watch?v=video123', 'video'],
  ['https://youtu.be/video123?si=tracking', 'video'],
  ['https://www.youtube.com/shorts/video123', 'short'],
];

for (const [url, objectType] of videoCases) {
  test(`identifies ${objectType}: ${url}`, () => {
    assert.deepEqual(identifyYouTubeUrl(url), {
      platform: 'youtube',
      objectType,
      objectId: 'video123',
      canonicalUrl: 'https://www.youtube.com/watch?v=video123',
    });
  });
}

test('identifies a Community post without carrying tracking parameters', () => {
  assert.deepEqual(
    identifyYouTubeUrl('http://youtube.com/post/post123?si=tracking'),
    {
      platform: 'youtube',
      objectType: 'post',
      objectId: 'post123',
      canonicalUrl: 'https://www.youtube.com/post/post123',
    },
  );
});

test('extracts video metadata and timestamped captions', async () => {
  const player = {
    videoDetails: {
      videoId: 'video123',
      title: 'Useful video',
      author: 'Example creator',
      channelId: 'channel123',
      shortDescription: '0:00 Start\n1:20 The useful part',
      lengthSeconds: '123',
      viewCount: '4567',
      thumbnail: {
        thumbnails: [
          {
            url: 'https://i.ytimg.com/vi/video123/maxresdefault.jpg',
            width: 1280,
            height: 720,
          },
        ],
      },
    },
    microformat: {
      playerMicroformatRenderer: {
        publishDate: '2026-09-01',
        likeCount: '28001',
      },
    },
    captions: {
      playerCaptionsTracklistRenderer: {
        captionTracks: [
          {
            baseUrl: 'https://www.youtube.com/api/timedtext?v=video123&lang=en',
            languageCode: 'en',
            name: { simpleText: 'English' },
          },
        ],
      },
    },
  };
  const html = `<script>var ytInitialPlayerResponse = ${JSON.stringify(player)};</script>`;
  const fetch = async (input) => {
    const url = String(input);
    if (url.includes('/api/timedtext')) {
      return new Response(
        '<transcript><text start="0" dur="2">Hello &amp; welcome.</text><text start="2">More context.</text></transcript>',
        { headers: { 'content-type': 'text/xml' } },
      );
    }
    if (url.includes('/oembed')) {
      return Response.json({ title: 'Fallback title' });
    }
    return new Response(html, { headers: { 'content-type': 'text/html' } });
  };

  const result = await enrichYouTubeUrl(
    'https://youtube.com/watch?v=video123',
    { fetch },
  );

  assert.equal(result.content.title, 'Useful video');
  assert.equal(result.content.stats.views, 4567);
  assert.equal(result.content.stats.likes, 28001);
  assert.equal(result.media.length, 1);
  assert.equal(result.media[0].id, 'youtube-video');
  assert.equal(result.media[0].kind, 'video');
  assert.equal(result.media[0].remoteUrl, undefined);
  assert.match(result.media[0].thumbnailUrl, /^https:\/\/i\.ytimg\.com\//);
  assert.equal(result.transcript.state, 'complete');
  assert.equal(result.transcript.text, 'Hello & welcome. More context.');
  assert.deepEqual(result.chapters, [
    { startSeconds: 0, title: 'Start' },
    { startSeconds: 80, title: 'The useful part' },
  ]);
});

test('uses optional Shorts microformat counts without failing on missing counts', async () => {
  const player = {
    videoDetails: { videoId: 'video123', title: 'Short', author: 'Creator' },
    microformat: {
      playerMicroformatRenderer: { likeCount: '20840', viewCount: '508184' },
    },
  };
  const fetch = async (input) =>
    String(input).includes('/oembed')
      ? Response.json({ title: 'Short' })
      : new Response(
          `<script>var ytInitialPlayerResponse = ${JSON.stringify(player)};</script>`,
        );
  const result = await enrichYouTubeUrl('https://youtube.com/shorts/video123', {
    fetch,
  });
  assert.deepEqual(result.content.stats, { views: 508184, likes: 20840 });

  delete player.microformat.playerMicroformatRenderer.likeCount;
  delete player.microformat.playerMicroformatRenderer.viewCount;
  const missing = await enrichYouTubeUrl(
    'https://youtube.com/shorts/video123',
    { fetch },
  );
  assert.equal(missing.content.stats.likes, undefined);
  assert.equal(missing.content.stats.views, undefined);
});

test('extracts Community text, ordered images, stats, and a linked video', async () => {
  const post = {
    postId: 'post123',
    authorText: { runs: [{ text: 'Example channel' }] },
    publishedTimeText: { simpleText: '2 days ago' },
    contentText: {
      runs: [
        { text: 'A useful post. Watch this: ' },
        {
          text: 'video',
          navigationEndpoint: { watchEndpoint: { videoId: 'linked123' } },
        },
      ],
    },
    voteCount: { simpleText: '1.2K' },
    backstageAttachment: {
      postMultiImageRenderer: {
        images: [
          {
            backstageImageRenderer: {
              image: {
                thumbnails: [
                  { url: 'https://yt3.ggpht.com/one-small', width: 100 },
                  { url: 'https://yt3.ggpht.com/one-large', width: 1000 },
                ],
              },
            },
          },
          {
            backstageImageRenderer: {
              image: {
                thumbnails: [{ url: 'https://yt3.ggpht.com/two', width: 900 }],
              },
            },
          },
        ],
      },
    },
  };
  const html = `<script>var ytInitialData = ${JSON.stringify({
    backstagePostThreadRenderer: { post: { backstagePostRenderer: post } },
  })};</script>`;
  const linkedPlayer = {
    videoDetails: {
      videoId: 'linked123',
      title: 'Linked video',
      author: 'Example channel',
    },
  };
  const linkedHtml = `<script>var ytInitialPlayerResponse = ${JSON.stringify(linkedPlayer)};</script>`;
  const fetch = async (input) => {
    const url = String(input);
    if (url.includes('/youtubei/v1/player')) {
      return Response.json(linkedPlayer);
    }
    if (url.includes('/oembed')) {
      return Response.json({ title: 'Linked video' });
    }
    if (url.includes('watch?v=linked123')) {
      return new Response(linkedHtml, {
        headers: { 'content-type': 'text/html' },
      });
    }
    return new Response(html, { headers: { 'content-type': 'text/html' } });
  };

  const result = await enrichYouTubeUrl('https://youtube.com/post/post123', {
    fetch,
  });

  assert.equal(result.content.author, 'Example channel');
  assert.equal(result.content.stats.likes, 1200);
  assert.deepEqual(
    result.media.map((media) => media.remoteUrl),
    ['https://yt3.ggpht.com/one-large', 'https://yt3.ggpht.com/two'],
  );
  assert.equal(result.relations[0].objectId, 'linked123');
  assert.equal(result.transcript.state, 'not_applicable');

  let savedItem = {
    _localId: 'post-item',
    payload: prepareCapturePayload({
      kind: 'share_capture',
      capture: { submitted_url: 'https://youtube.com/post/post123' },
    }),
  };
  const updateItem = async (item, updates) => {
    savedItem = { ...item, ...updates };
    return savedItem;
  };
  await runCaptureEnrichment(savedItem, updateItem, { fetch });
  assert.equal(savedItem.payload.related_items.length, 1);
  assert.equal(savedItem.payload.related_items[0].state, 'complete');
  assert.equal(
    savedItem.payload.related_items[0].content.title,
    'Linked video',
  );
});

test('persists running and complete job states around enrichment', async () => {
  const player = {
    videoDetails: { title: 'Saved title', author: 'Creator' },
  };
  const html = `<script>var ytInitialPlayerResponse = ${JSON.stringify(player)};</script>`;
  const payload = prepareCapturePayload({
    kind: 'share_capture',
    capture: {
      submitted_url: 'https://youtube.com/watch?v=video123',
    },
  });
  let savedItem = { _localId: 'item-1', payload };
  const states = [];
  const updateItem = async (item, updates) => {
    states.push(updates.payload.jobs.enrichment.state);
    savedItem = { ...item, ...updates };
    return savedItem;
  };

  assert.equal(isPendingCaptureItem(savedItem), true);
  await runCaptureEnrichment(savedItem, updateItem, {
    fetch: async (input) => {
      if (String(input).includes('/oembed')) {
        return Response.json({ title: 'Fallback' });
      }
      return new Response(html, { headers: { 'content-type': 'text/html' } });
    },
  });

  assert.deepEqual(states, ['running', 'complete']);
  assert.equal(savedItem.payload.content.title, 'Saved title');
  assert.equal(savedItem.payload.transcript.state, 'not_applicable');
});
