import assert from 'node:assert/strict';
import test from 'node:test';
import { buildManualCapture } from './capture/pipeline.mjs';
import { buildShareCapture } from './share-capture.js';
import { normalizeSavedItem } from './saved-item.mjs';

test('manual and native shares of unknown HTTPS URLs become pending generic links', () => {
  const url = 'https://example.com/article?utm_source=share';
  for (const payload of [
    buildManualCapture(`Read this ${url}`),
    buildShareCapture({
      sharedPayloads: [{ value: `${url}.` }],
      resolvedSharedPayloads: [],
      error: null,
    }),
  ]) {
    const item = normalizeSavedItem({ payload, tags: [] });
    assert.equal(item.itemType, 'link');
    assert.equal(item.platform, null);
    assert.equal(item.sourceUrl, url);
    assert.equal(item.canonicalUrl, null);
    assert.equal(item.processStatus, 'pending');
    assert.deepEqual(item.payload, { schemaVersion: 1 });
  }
  assert.equal(
    normalizeSavedItem({ payload: buildManualCapture(`Read this ${url}`) })
      .annotation,
    'Read this',
  );
});

test('known social URLs stay social and unsupported URL forms stay notes', () => {
  assert.equal(
    normalizeSavedItem({
      payload: buildManualCapture(
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      ),
    }).itemType,
    'social',
  );
  assert.equal(buildManualCapture('http://example.com'), null);
  assert.equal(buildManualCapture('https://user:pass@example.com'), null);
  assert.equal(buildManualCapture('https://example.com:8443'), null);
  assert.equal(buildManualCapture('A plain note'), null);
  const unsupportedShare = buildShareCapture({
    sharedPayloads: [{ value: 'http://example.com' }],
    resolvedSharedPayloads: [],
    error: null,
  });
  assert.equal(
    normalizeSavedItem({ payload: unsupportedShare }).annotation,
    'http://example.com',
  );
});
