import assert from 'node:assert/strict';
import test from 'node:test';

import {
  migrateLocalState,
  migrateStoredState,
  RECOVERY_ITEMS_KEY,
} from './cache-migration.mjs';

test('moves legacy note text into user-owned annotation', () => {
  const { items, queue } = migrateLocalState(
    [
      {
        id: 4,
        _localId: 'cloud-4',
        payload: { text: 'My note', comment: 'Aside' },
        tags: [],
      },
    ],
    [
      {
        id: 'action-1',
        localId: 'cloud-4',
        type: 'update',
        item: { id: 4, _localId: 'cloud-4', payload: { text: 'My note' } },
      },
    ],
  );
  assert.equal(items[0].itemType, 'note');
  assert.equal(items[0].annotation, 'My note');
  assert.equal(items[0].payload.schemaVersion, 1);
  assert.equal(queue[0].id, 'action-1');
  assert.equal(queue[0].item.annotation, 'My note');
});

test('backs up legacy storage before writing migrated state', async () => {
  const values = new Map([
    [
      'saved-items:v1',
      JSON.stringify([{ _localId: 'one', payload: { text: 'One' } }]),
    ],
    ['saved-items-publishing-queue:v1', '[]'],
  ]);
  const storage = {
    multiGet: async (keys) => keys.map((key) => [key, values.get(key) ?? null]),
    multiSet: async (entries) =>
      entries.forEach(([key, value]) => values.set(key, value)),
  };
  const result = await migrateStoredState(storage);
  assert.equal(result.items[0].annotation, 'One');
  assert.equal(values.has(RECOVERY_ITEMS_KEY), true);
});

test('keeps an invalid local record visible with a migration issue', () => {
  const { items } = migrateLocalState([null], []);
  assert.equal(items[0].processStatus, 'failed');
  assert.equal(
    items[0].payload.processing.issues[0].code,
    'LEGACY_RECORD_INVALID',
  );
});
