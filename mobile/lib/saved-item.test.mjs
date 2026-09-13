import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MAX_COMMENTS,
  MAX_MEDIA,
  applySavedItemChanges,
  canonicalPayloadFromExtraction,
  normalizeSavedItem,
  validateSavedItem,
  writableSavedItem,
  writableSavedItemUpdate,
} from './saved-item.mjs';
import { rawExtractionFromResult } from './capture/raw-extraction.mjs';

test('editing a note preserves the submitted text and tags', () => {
  const original = normalizeSavedItem({
    itemType: 'note',
    annotation: 'Before',
    tags: ['old'],
    payload: { schemaVersion: 1 },
  });
  const updated = applySavedItemChanges(
    original,
    { annotation: 'After', tags: ['new'] },
    '2026-09-12T12:00:00.000Z',
  );
  assert.equal(updated.annotation, 'After');
  assert.deepEqual(updated.tags, ['new']);
  assert.equal(updated.updatedAt, '2026-09-12T12:00:00.000Z');
  assert.equal(
    applySavedItemChanges(updated, { text: 'Legacy edit' }, updated.updatedAt)
      .annotation,
    'Legacy edit',
  );
});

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

test('older cached items gain a list and writes retain explicit list membership', () => {
  assert.equal(
    normalizeSavedItem({ itemType: 'note', annotation: 'old' }).listId,
    '1',
  );
  assert.equal(
    normalizeSavedItem({ itemType: 'note', annotation: 'old', archived: true })
      .listId,
    '4',
  );
  const item = writableSavedItem({
    itemType: 'note',
    annotation: 'new',
    listId: '2',
    processStatus: 'complete',
    payload: { schemaVersion: 1 },
    tags: [],
  });
  assert.equal(item.listId, '2');
});

test('social text edits omit empty annotation media without losing captured content', () => {
  const item = normalizeSavedItem({
    itemType: 'social',
    platform: 'instagram',
    sourceUrl: 'https://www.instagram.com/p/example/',
    processStatus: 'complete',
    payload: { schemaVersion: 1, content: { text: 'Original post' } },
  });
  const textOnly = writableSavedItemUpdate(item, {
    annotation: 'My note',
    payload: { ...item.payload, annotationMedia: [] },
  });
  assert.equal(textOnly.annotation, 'My note');
  assert.deepEqual(textOnly.payload, item.payload);

  const ownImage = {
    id: 'own-1',
    type: 'image',
    storagePath: 'own/1.jpg',
    position: 0,
  };
  const withImage = writableSavedItemUpdate(item, {
    payload: { ...item.payload, annotationMedia: [ownImage] },
  });
  assert.deepEqual(withImage.payload.annotationMedia, [ownImage]);
  const cleared = writableSavedItemUpdate(
    { ...item, payload: withImage.payload },
    { payload: { ...item.payload, annotationMedia: [] } },
  );
  assert.deepEqual(cleared.payload.annotationMedia, []);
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

test('successful retry clears previous extraction failures', () => {
  const payload = canonicalPayloadFromExtraction(
    { content: { body: 'Recovered post' } },
    {
      processing: {
        attempts: 1,
        issues: [{ code: 'capture_enrichment_failed' }],
      },
    },
  );
  assert.equal(payload.processing.attempts, 2);
  assert.deepEqual(payload.processing.issues, []);
});

test('recapture preserves personal images separately from source media', () => {
  const ownImage = {
    id: 'own-1',
    type: 'image',
    storagePath: 'sha256/aa/own.jpg',
    position: 0,
  };
  const payload = canonicalPayloadFromExtraction(
    {
      content: { body: 'Fresh post' },
      media: [{ kind: 'image', remoteUrl: 'https://example.com/post.jpg' }],
    },
    { annotationMedia: [ownImage] },
  );
  assert.deepEqual(payload.annotationMedia, [ownImage]);
  assert.equal(payload.media[0].sourceUrl, 'https://example.com/post.jpg');
});

test('link note updates send only personal changes, not stale captured content', () => {
  const item = normalizeSavedItem({
    itemType: 'link',
    sourceUrl: 'https://example.com/story',
    annotation: 'Old note',
    tags: ['keep'],
    processStatus: 'complete',
    payload: {
      schemaVersion: 1,
      content: { title: 'Old captured title' },
      media: [
        {
          id: 'source-image',
          type: 'image',
          sourceUrl: 'https://example.com/cover.jpg',
          position: 0,
        },
      ],
    },
  });
  const ownImage = {
    id: 'own-1',
    type: 'image',
    storagePath: 'sha256/aa/own.jpg',
    position: 0,
  };
  assert.deepEqual(
    writableSavedItemUpdate(item, {
      annotation: 'Updated note',
      tags: [],
      payload: { ...item.payload, annotationMedia: [ownImage] },
    }),
    {
      annotation: 'Updated note',
      tags: [],
      listId: '1',
      payload: { schemaVersion: 1, annotationMedia: [ownImage] },
    },
  );
  assert.deepEqual(writableSavedItemUpdate(item, { annotation: '' }), {
    annotation: '',
    tags: ['keep'],
    listId: '1',
  });
  assert.deepEqual(
    writableSavedItemUpdate(item, {
      payload: { ...item.payload, annotationMedia: [] },
    }),
    {
      annotation: 'Old note',
      tags: ['keep'],
      listId: '1',
      payload: { schemaVersion: 1, annotationMedia: [] },
    },
  );
  assert.equal(writableSavedItemUpdate(item, { listId: '2' }).listId, '2');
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

test('publishes a sanitized raw snapshot beside the canonical payload', () => {
  const sourceUrl = 'https://x.com/a/status/12';
  const result = {
    identity: { platform: 'twitter' },
    content: { body: 'Public text' },
    rawSources: {
      publicSyndication: {
        text: 'Public text',
        access_token: 'secret-value',
        mediaUrl: 'https://cdn.example.com/image?token=secret-value',
      },
    },
    extractor: { version: 'twitter-v1' },
  };
  const item = writableSavedItem({
    itemType: 'social',
    platform: 'twitter',
    sourceUrl,
    processStatus: 'complete',
    annotation: '',
    tags: [],
    payload: canonicalPayloadFromExtraction(result),
    _rawExtraction: rawExtractionFromResult(result, sourceUrl),
  });
  assert.equal(item.payload.content.text, 'Public text');
  assert.equal(
    item.rawExtraction.data.sources.publicSyndication.text,
    'Public text',
  );
  assert.equal(
    JSON.stringify(item.rawExtraction).includes('secret-value'),
    false,
  );
  assert.equal(
    JSON.stringify(item.payload).includes('publicSyndication'),
    false,
  );
});
