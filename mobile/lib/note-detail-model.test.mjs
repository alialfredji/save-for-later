import assert from 'node:assert/strict';
import test from 'node:test';

import { noteDetailModel, videoPosterSize } from './note-detail-model.mjs';

test('social tabs expose content, media, comments, article, and metadata separately', () => {
  const model = noteDetailModel({
    itemType: 'social',
    platform: 'twitter',
    sourceUrl: 'https://x.com/user/status/1',
    annotation: 'My thought',
    payload: {
      content: { text: 'Post body' },
      engagement: { views: 0, likes: 24, capturedAt: '2026-09-12' },
      media: [
        { type: 'image', sourceUrl: 'https://example.com/image.jpg' },
        { type: 'video', sourceUrl: 'https://example.com/video.mp4' },
      ],
      annotationMedia: [{ type: 'image', storagePath: 'mine/1.jpg' }],
      comments: { items: [{ text: 'A comment' }] },
      articles: [{ title: 'Article' }],
    },
  });
  assert.deepEqual(model.tabs, [
    'Read',
    'Images',
    'Video',
    'Comments',
    'Article',
    'Notes',
    'Info',
  ]);
  assert.equal(model.body, 'Post body');
  assert.equal(model.metrics[0].value, 0);
  assert.equal(model.ownImages.length, 1);
  assert.equal(model.images.length, 1);
});

test('personal note keeps its own text and images on Notes', () => {
  const model = noteDetailModel({
    itemType: 'note',
    annotation: 'First line\nMore text',
    payload: { media: [{ type: 'image', storagePath: 'mine/1.jpg' }] },
  });
  assert.deepEqual(model.tabs, ['Notes', 'Info']);
  assert.equal(model.title, '');
  assert.equal(model.body, 'First line\nMore text');
  assert.equal(model.ownImages.length, 1);
});

test('link without optional context only shows available tabs', () => {
  const model = noteDetailModel({
    itemType: 'link',
    sourceUrl: 'javascript:alert(1)',
    payload: { content: { title: 'A saved page', description: 'Summary' } },
  });
  assert.deepEqual(model.tabs, ['Read', 'Notes', 'Info']);
  assert.equal(model.sourceUrl, null);
  assert.equal(model.body, 'Summary');
});

test('video poster respects measured media dimensions and platform fallback', () => {
  assert.deepEqual(
    videoPosterSize({ platform: 'youtube', payload: { media: [] } }, 360, 800),
    { width: 360, height: 202.5 },
  );
  const portrait = videoPosterSize(
    {
      platform: 'tiktok',
      payload: { media: [{ type: 'video', width: 720, height: 1280 }] },
    },
    360,
    800,
  );
  assert.ok(Math.abs(portrait.height - 440) < 0.01);
  assert.ok(Math.abs(portrait.width - 247.5) < 0.01);
});

test('exposes the downloadable video without changing poster selection', () => {
  const model = noteDetailModel({
    itemType: 'social',
    platform: 'instagram',
    payload: {
      media: [
        {
          id: 'video-1',
          type: 'video',
          sourceUrl: 'https://cdn.example/video.mp4',
          thumbnailSourceUrl: 'https://cdn.example/poster.jpg',
          position: 0,
        },
      ],
    },
  });
  assert.equal(model.video.id, 'video-1');
  assert.deepEqual(
    model.videos.map((video) => video.id),
    ['video-1'],
  );
  assert.equal(model.thumbnail, model.video);
  assert.ok(model.tabs.includes('Video'));
});

test('YouTube thumbnail transcript still gets a Video tab', () => {
  const model = noteDetailModel({
    itemType: 'social',
    platform: 'youtube',
    payload: {
      content: { title: 'Watch this' },
      media: [
        {
          type: 'thumbnail',
          sourceUrl: 'https://example.com/poster.jpg',
          transcript: { text: 'Spoken words' },
        },
      ],
    },
  });
  assert.ok(model.tabs.includes('Video'));
  assert.equal(model.video.id, 'youtube-video');
  assert.equal(
    model.thumbnail.thumbnailSourceUrl,
    'https://example.com/poster.jpg',
  );
  assert.deepEqual(
    model.videos.map((video) => video.id),
    ['youtube-video'],
  );
  assert.ok(!model.tabs.includes('Images'));
});

test('every supported top-level video is downloadable while excluded platforms stay read-only', () => {
  const payload = {
    media: [
      {
        id: 'video-1',
        type: 'video',
        sourceUrl: 'https://cdn.example/1.mp4',
        position: 0,
      },
      {
        id: 'video-2',
        type: 'video',
        sourceUrl: 'https://cdn.example/2.mp4',
        position: 1,
      },
    ],
  };
  assert.deepEqual(
    noteDetailModel({
      itemType: 'social',
      platform: 'threads',
      payload,
    }).videos.map((video) => video.id),
    ['video-1', 'video-2'],
  );
  assert.deepEqual(
    noteDetailModel({ itemType: 'social', platform: 'substack', payload })
      .videos,
    [],
  );
  assert.deepEqual(
    noteDetailModel({ itemType: 'social', platform: 'reddit', payload }).videos,
    [],
  );
});

test('nested article images stay with Article and do not create source Images tab', () => {
  const model = noteDetailModel({
    itemType: 'social',
    platform: 'twitter',
    payload: {
      articles: [
        {
          title: 'Long read',
          text: 'Article body',
          media: [
            { type: 'image', sourceUrl: 'https://example.com/article.jpg' },
          ],
        },
      ],
    },
  });
  assert.ok(model.tabs.includes('Article'));
  assert.ok(!model.tabs.includes('Images'));
});

test('lightweight emphasis markers are removed from captured text', () => {
  const model = noteDetailModel({
    itemType: 'social',
    payload: { content: { text: 'An **important** idea.' } },
  });
  assert.equal(model.body, 'An important idea.');
});

test('reader does not repeat a title or description already in extracted body', () => {
  const model = noteDetailModel({
    itemType: 'link',
    payload: {
      content: {
        title: 'Page title',
        description: 'First paragraph',
        text: 'Page title\nFirst paragraph\nMore content',
      },
    },
  });
  assert.equal(model.body, 'First paragraph\nMore content');
  assert.equal(model.description, '');
});

test('a long social caption is body text and engagement remains available', () => {
  const caption = 'A useful idea about stories. '.repeat(30).trim();
  const model = noteDetailModel({
    itemType: 'social',
    platform: 'instagram',
    payload: {
      content: { title: caption, text: caption },
      engagement: { likes: 9119, comments: 173 },
    },
  });
  assert.equal(model.title, '');
  assert.equal(model.body, caption);
  assert.deepEqual(
    model.metrics.map((metric) => [metric.key, metric.value]),
    [
      ['likes', 9119],
      ['comments', 173],
    ],
  );
});

test('generic author-based social placeholders do not appear in Read', () => {
  const model = noteDetailModel({
    itemType: 'social',
    platform: 'linkedin',
    payload: {
      content: {
        title: 'Susan Chen posted on LinkedIn',
        text: 'Susan Chen posted images on LinkedIn',
      },
      media: [{ type: 'image', storagePath: 'capture/1.jpg' }],
    },
  });
  assert.equal(model.title, '');
  assert.equal(model.body, '');
  assert.ok(model.tabs.includes('Images'));
});

test('a URL-only social title uses the article headline without copying its body to Read', () => {
  const model = noteDetailModel({
    itemType: 'social',
    platform: 'twitter',
    payload: {
      content: { title: 'https://x.com/i/article/123' },
      articles: [
        { title: 'A clear article headline', text: 'Long article text.' },
      ],
    },
  });
  assert.equal(model.title, 'A clear article headline');
  assert.equal(model.body, '');
  assert.ok(model.tabs.includes('Article'));
});
