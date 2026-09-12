import assert from 'node:assert/strict';
import test from 'node:test';

import { noteDetailMarkdown } from './note-detail-markdown.mjs';

test('copies all social sections and uses stored image URLs', () => {
  const markdown = noteDetailMarkdown(
    {
      itemType: 'social',
      platform: 'threads',
      sourceUrl: 'https://www.threads.net/@a/post/1',
      annotation: 'My own thought',
      tags: ['research'],
      payload: {
        content: { text: 'Main post' },
        engagement: { likes: 10, comments: 2 },
        media: [
          {
            type: 'image',
            storagePath: 'captures/image.jpg',
            sourceUrl: 'https://elsewhere.test/old.jpg',
          },
          {
            type: 'video',
            sourceUrl: 'https://elsewhere.test/video.mp4',
            transcript: { text: 'Spoken words' },
          },
        ],
        annotationMedia: [{ type: 'image', storagePath: 'own/image.jpg' }],
        comments: {
          items: [{ author: { name: 'Ada' }, likes: 3, text: 'Good post' }],
        },
        articles: [{ title: 'Further reading', text: 'Article text' }],
      },
    },
    { resolveMediaUrl: (path) => `https://server.test/v1/files/${path}` },
  );
  for (const expected of [
    'Likes: 10 · Comments: 2',
    '## Read\n\nMain post',
    'https://server.test/v1/files/captures/image.jpg',
    'Spoken words',
    'Good post',
    'Article text',
    'My own thought',
    'https://server.test/v1/files/own/image.jpg',
    'Tags: #research',
  ])
    assert.ok(markdown.includes(expected), expected);
  assert.ok(!markdown.includes('old.jpg'));
});

test('personal note exports its own text and images without Read', () => {
  const markdown = noteDetailMarkdown({
    itemType: 'note',
    annotation: 'Private text',
    payload: {
      media: [{ type: 'image', sourceUrl: 'https://example.com/image.jpg' }],
    },
  });
  assert.ok(markdown.includes('## Notes'));
  assert.ok(markdown.includes('Private text'));
  assert.ok(markdown.includes('https://example.com/image.jpg'));
  assert.ok(!markdown.includes('## Read'));
});
