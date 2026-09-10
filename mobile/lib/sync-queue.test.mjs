import assert from 'node:assert/strict';
import test from 'node:test';

import {
  addQueueAction,
  completeQueueAction,
  hasPendingAction,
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
