import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MAX_COMMENTS,
  MAX_MEDIA,
  canonicalPayloadFromExtraction,
  normalizeSavedItem,
  validateSavedItem,
} from './saved-item.mjs';

test('normalizes a social capture at the adapter boundary', () => {
  const item = normalizeSavedItem({
    payload: {
      kind: 'share_capture',
      text: 'generated display text',
      capture: { submitted_url: 'https://x.com/a/status/12' },
      identity: {
        platform: 'twitter',
        objectId: '12',
        canonicalUrl: 'https://x.com/a/status/12',
      },
    },
  });
  assert.equal(item.itemType, 'social');
  assert.equal(item.platformItemId, '12');
  assert.equal(item.annotation, '');
  assert.equal(item.payload.schemaVersion, 1);
});

test('maps provider output to bounded canonical payload', () => {
  const payload = canonicalPayloadFromExtraction({
    capturedAt: '2026-09-11T12:00:00Z',
    content: {
      title: 'Title',
      body: 'Body',
      author: 'Creator',
      stats: { bookmarks: 3 },
    },
    media: Array.from({ length: MAX_MEDIA + 2 }, (_, index) => ({
      kind: 'image',
      remoteUrl: `https://example.com/${index}.jpg`,
    })),
    relations: [
      {
        type: 'article',
        canonicalUrl: 'https://example.com/story',
        title: 'Story',
      },
    ],
  });
  assert.equal(payload.content.title, 'Title');
  assert.equal(payload.content.text, 'Body');
  assert.equal(payload.engagement.saves, 3);
  assert.equal(payload.media.length, MAX_MEDIA);
  assert.equal(payload.links[0].url, 'https://example.com/story');
});

test('client validation enforces canonical collection limits', () => {
  const item = normalizeSavedItem({
    annotation: 'x',
    itemType: 'note',
    processStatus: 'complete',
    payload: {
      schemaVersion: 1,
      comments: { items: Array(MAX_COMMENTS + 1).fill({}) },
    },
  });
  assert.deepEqual(validateSavedItem(item), ['too many comments']);
});
