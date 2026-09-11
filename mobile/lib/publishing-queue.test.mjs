import assert from 'node:assert/strict';
import test from 'node:test';
import {
  completeQueueAction,
  drainPublishingQueue,
  repairPendingCloudItems,
} from './sync-queue.mjs';

function harness(initialQueue, publish) {
  let queue = initialQueue;
  const calls = [];
  const failures = [];
  return {
    get queue() {
      return queue;
    },
    set queue(value) {
      queue = value;
    },
    calls,
    failures,
    run: () =>
      drainPublishingQueue({
        getQueue: () => queue,
        publish: async (action) => {
          calls.push(action.id);
          return publish(action);
        },
        onFailure: async (action, error) =>
          failures.push({ id: action.id, message: error.message }),
        onSuccess: async (action, result) => {
          queue = completeQueueAction(queue, action.id, result?.id);
        },
      }),
  };
}

test('an orphan action does not prevent an independent create from syncing', async () => {
  const worker = harness(
    [
      { id: 'orphan', localId: 'old', type: 'update', cloudId: null },
      { id: 'new', localId: 'new', type: 'create' },
    ],
    async (action) => {
      if (action.type === 'update' && action.cloudId == null)
        throw new Error('Waiting for cloud create');
      return { id: 42 };
    },
  );
  await worker.run();
  assert.deepEqual(worker.calls, ['orphan', 'new']);
  assert.deepEqual(
    worker.queue.map(({ id }) => id),
    ['orphan'],
  );
  assert.equal(worker.failures.length, 1);
});

test('failure blocks later actions for that item while another item keeps FIFO and cloud IDs', async () => {
  const seenIds = [];
  const worker = harness(
    [
      { id: 'a-create', localId: 'a', type: 'create' },
      { id: 'a-update', localId: 'a', type: 'update' },
      { id: 'b-create', localId: 'b', type: 'create' },
      { id: 'b-update', localId: 'b', type: 'update', cloudId: null },
      { id: 'a-delete', localId: 'a', type: 'delete' },
    ],
    async (action) => {
      if (action.localId === 'a') throw new Error('Rejected item');
      seenIds.push(action.cloudId);
      return { id: 27 };
    },
  );
  await worker.run();
  assert.deepEqual(worker.calls, ['a-create', 'b-create', 'b-update']);
  assert.deepEqual(seenIds, [undefined, 27]);
  assert.deepEqual(
    worker.queue.map(({ id }) => id),
    ['a-create', 'a-update', 'a-delete'],
  );
});

test('transient failures retry once on a later pass and then release dependent updates', async () => {
  let offline = true;
  const worker = harness(
    [
      { id: 'create', localId: 'item', type: 'create' },
      { id: 'update', localId: 'item', type: 'update' },
    ],
    async (action) => {
      if (offline) throw new Error('Offline');
      if (action.type === 'update') assert.equal(action.cloudId, 10);
      return { id: 10 };
    },
  );
  await worker.run();
  assert.deepEqual(worker.calls, ['create']);
  offline = false;
  await worker.run();
  assert.deepEqual(worker.calls, ['create', 'create', 'update']);
  assert.equal(worker.queue.length, 0);
});

test('capture-key repair releases an interrupted item without republishing its create', async () => {
  const capture = {
    captured_at: '2026-09-11T00:00:00Z',
    submitted_url: 'https://example.org/article',
  };
  const item = {
    id: 'local',
    _localId: 'local',
    _syncStatus: 'failed',
    payload: { capture, jobs: { enrichment: { state: 'complete' } } },
  };
  const cloudItem = {
    id: 99,
    created_at: capture.captured_at,
    payload: { capture },
  };
  const repaired = repairPendingCloudItems(
    [item],
    [
      { id: 'interrupted-create', type: 'create', localId: 'local', item },
      {
        id: 'enriched-update',
        type: 'update',
        localId: 'local',
        cloudId: null,
        item,
      },
      { id: 'later', type: 'create', localId: 'other' },
    ],
    [cloudItem],
  );
  const worker = harness(repaired.queue, async (action) => {
    if (action.localId === 'local') {
      assert.equal(action.type, 'update');
      assert.equal(action.cloudId, 99);
      assert.equal(action.item.payload.jobs.enrichment.state, 'complete');
    }
    return { id: action.cloudId || 100 };
  });
  await worker.run();
  assert.deepEqual(worker.calls, ['enriched-update', 'later']);
  assert.equal(worker.queue.length, 0);
});

test('a pass remains bounded when publishing adds more work', async () => {
  const worker = harness(
    [{ id: 'initial', localId: 'item', type: 'create' }],
    async () => {
      worker.queue = [
        ...worker.queue,
        { id: 'added', localId: 'other', type: 'create' },
      ];
      return { id: 1 };
    },
  );
  await worker.run();
  assert.deepEqual(worker.calls, ['initial']);
  assert.deepEqual(
    worker.queue.map(({ id }) => id),
    ['added'],
  );
});
