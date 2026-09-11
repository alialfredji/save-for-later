import assert from 'node:assert/strict';
import test from 'node:test';

import {
  addQueueAction,
  completeQueueAction,
  hasPendingAction,
  repairPendingCloudItems,
} from './sync-queue.mjs';

test('actions remain first in, first out', () => {
  const first = { id: 'a', localId: 'note-1', type: 'create' };
  const second = { id: 'b', localId: 'note-2', type: 'create' };
  const queue = addQueueAction(addQueueAction([], first), second);

  assert.deepEqual(queue, [first, second]);
  assert.deepEqual(completeQueueAction(queue, 'a'), [second]);
});

test('a published create passes its cloud id to later local actions', () => {
  const queue = [
    { id: 'a', localId: 'note-1', type: 'create' },
    { id: 'b', localId: 'note-1', type: 'update', cloudId: null },
    { id: 'c', localId: 'note-1', type: 'delete', cloudId: null },
  ];
  const remaining = completeQueueAction(queue, 'a', 42);

  assert.deepEqual(
    remaining.map((action) => action.cloudId),
    [42, 42],
  );
  assert.equal(hasPendingAction(remaining, 'note-1'), true);
});

test('an item is no longer pending after its final action completes', () => {
  const queue = [{ id: 'a', localId: 'note-1', type: 'update' }];
  const remaining = completeQueueAction(queue, 'a');

  assert.equal(hasPendingAction(remaining, 'note-1'), false);
});

test('repairs a stale local id after its create reached the cloud', () => {
  const capture = {
    captured_at: '2026-09-10T23:39:54.778Z',
    submitted_url: 'https://youtube.com/watch?v=example',
  };
  const original = {
    id: 'item-1',
    _localId: 'item-1',
    _syncStatus: 'pending',
    updated_at: '2026-09-10T23:39:56.000Z',
    payload: {
      capture,
      jobs: { enrichment: { state: 'complete' } },
    },
  };
  const duplicate = {
    id: 42,
    _localId: 'cloud-42',
    _syncStatus: 'pending',
    updated_at: '2026-09-10T23:39:55.000Z',
    payload: {
      capture,
      jobs: { enrichment: { state: 'running' } },
    },
  };
  const cloudItem = {
    id: 42,
    created_at: '2026-09-10T23:39:54.900Z',
    payload: duplicate.payload,
  };
  const queue = [
    { id: 'a', localId: 'item-1', type: 'update', cloudId: null },
    { id: 'b', localId: 'cloud-42', type: 'update', cloudId: null },
  ];

  const repaired = repairPendingCloudItems([original, duplicate], queue, [
    cloudItem,
  ]);

  assert.equal(repaired.items.length, 1);
  assert.equal(repaired.items[0].id, 42);
  assert.equal(repaired.items[0].payload.jobs.enrichment.state, 'complete');
  assert.deepEqual(
    repaired.queue.map((action) => action.cloudId),
    [42, 42],
  );
  assert.equal(
    repaired.queue.every(
      (action) => action.localId === repaired.items[0]._localId,
    ),
    true,
  );
});
