import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Network from 'expo-network';

import {
  createSavedPayload as publishSavedPayload,
  deleteSavedItem as publishDelete,
  getSavedItems as getCloudItems,
  updateSavedItem as publishUpdate,
} from './supabase';
import {
  addQueueAction,
  completeQueueAction,
  drainPublishingQueue,
  hasPendingAction,
  repairPendingCloudItems,
} from './sync-queue.mjs';

const ITEMS_KEY = 'saved-items:v1';
const QUEUE_KEY = 'saved-items-publishing-queue:v1';
const RETRY_INTERVAL_MS = 15000;

let items = [];
let queue = [];
let initialized = false;
let processing = false;
let mutation = Promise.resolve();
let networkSubscription;
let retryTimer;
const listeners = new Set();

function makeId(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function localIdFor(item) {
  return item._localId || `cloud-${item.id}`;
}

function syncedItem(item, localId = localIdFor(item)) {
  return { ...item, _localId: localId, _syncStatus: 'synced' };
}

function notify() {
  const snapshot = [...items];
  listeners.forEach((listener) => listener(snapshot));
}

async function persist() {
  await AsyncStorage.multiSet([
    [ITEMS_KEY, JSON.stringify(items)],
    [QUEUE_KEY, JSON.stringify(queue)],
  ]);
}

function serialize(task) {
  const result = mutation.then(task, task);
  mutation = result.catch(() => {});
  return result;
}

function sortItems(nextItems) {
  return nextItems.sort(
    (left, right) => new Date(right.created_at) - new Date(left.created_at),
  );
}

async function loadLocalState() {
  if (initialized) {
    return;
  }

  const [[, storedItems], [, storedQueue]] = await AsyncStorage.multiGet([
    ITEMS_KEY,
    QUEUE_KEY,
  ]);
  items = storedItems ? JSON.parse(storedItems) : [];
  queue = storedQueue ? JSON.parse(storedQueue) : [];
  initialized = true;
  notify();
}

function actionCloudId(action) {
  if (action.cloudId != null) {
    return action.cloudId;
  }

  const item = items.find((candidate) => candidate._localId === action.localId);
  return typeof item?.id === 'number' ? item.id : null;
}

async function publishAction(action) {
  if (action.type === 'create') {
    return publishSavedPayload(action.item.payload);
  }

  const cloudId = actionCloudId(action);
  if (cloudId == null) {
    throw new Error('Waiting for this item to be created in the cloud.');
  }

  if (action.type === 'delete') {
    await publishDelete(cloudId);
    return null;
  }

  return publishUpdate(
    { ...action.item, id: cloudId },
    { payload: action.item.payload, tags: action.item.tags },
  );
}

export async function processPublishingQueue() {
  await loadLocalState();
  if (processing || queue.length === 0) {
    return;
  }

  processing = true;
  try {
    await drainPublishingQueue({
      getQueue: () => queue,
      publish: publishAction,
      onFailure: async (action, error) => {
        await serialize(async () => {
          items = items.map((item) =>
            item._localId === action.localId
              ? {
                  ...item,
                  _syncStatus: 'failed',
                  _syncError: error?.message || String(error),
                }
              : item,
          );
          await persist();
          notify();
        });
      },
      onSuccess: (action, cloudItem) =>
        serialize(async () => {
          queue = completeQueueAction(queue, action.id, cloudItem?.id);
          const localItem = items.find(
            (item) => item._localId === action.localId,
          );

          if (localItem && cloudItem) {
            const pending = hasPendingAction(queue, action.localId);
            items = items.map((item) =>
              item._localId === action.localId
                ? pending
                  ? {
                      ...item,
                      id: cloudItem.id,
                      created_at: cloudItem.created_at,
                      _syncStatus: 'pending',
                    }
                  : syncedItem(cloudItem, action.localId)
                : item,
            );
          } else if (localItem && !hasPendingAction(queue, action.localId)) {
            items = items.map((item) =>
              item._localId === action.localId
                ? { ...item, _syncStatus: 'synced' }
                : item,
            );
          }

          await persist();
          notify();
        }),
    });
  } finally {
    processing = false;
  }
}

export async function refreshSavedItems() {
  await loadLocalState();
  await processPublishingQueue();

  const cloudItems = await getCloudItems();
  await serialize(async () => {
    const repaired = repairPendingCloudItems(items, queue, cloudItems);
    items = repaired.items;
    queue = repaired.queue;
    const pendingLocalIds = new Set(queue.map((action) => action.localId));
    const hiddenCloudIds = new Set(
      queue
        .filter((action) => action.type === 'delete')
        .map((action) => action.cloudId)
        .filter((id) => id != null),
    );
    const cloudById = new Map(
      cloudItems.map((item) => [String(item.id), item]),
    );
    const localByCloudId = new Map(
      items
        .filter((item) => typeof item.id === 'number')
        .map((item) => [String(item.id), item]),
    );
    const merged = [];

    for (const localItem of items) {
      if (pendingLocalIds.has(localItem._localId)) {
        merged.push(localItem);
        cloudById.delete(String(localItem.id));
      }
    }

    for (const cloudItem of cloudById.values()) {
      if (!hiddenCloudIds.has(cloudItem.id)) {
        const existingItem = localByCloudId.get(String(cloudItem.id));
        merged.push(syncedItem(cloudItem, existingItem?._localId));
      }
    }

    items = sortItems(merged);
    await persist();
    notify();
  });

  await processPublishingQueue();

  return [...items];
}

export async function initializeLocalFirstSync() {
  await loadLocalState();

  if (!networkSubscription) {
    networkSubscription = Network.addNetworkStateListener((state) => {
      if (state.isConnected && state.isInternetReachable !== false) {
        processPublishingQueue().catch(() => {});
      }
    });
  }

  if (!retryTimer) {
    retryTimer = setInterval(() => {
      processPublishingQueue().catch(() => {});
    }, RETRY_INTERVAL_MS);
  }

  const networkState = await Network.getNetworkStateAsync();
  if (networkState.isConnected && networkState.isInternetReachable !== false) {
    await refreshSavedItems();
  }

  return [...items];
}

export function stopLocalFirstSync() {
  networkSubscription?.remove();
  networkSubscription = undefined;
  if (retryTimer) {
    clearInterval(retryTimer);
    retryTimer = undefined;
  }
}

export function subscribeSavedItems(listener) {
  listeners.add(listener);
  listener([...items]);
  return () => listeners.delete(listener);
}

async function saveLocalItem(item, type) {
  return serialize(async () => {
    const existingIndex = items.findIndex(
      (candidate) => candidate._localId === item._localId,
    );
    const existingItem = items[existingIndex];
    const cloudId =
      typeof item.id === 'number'
        ? item.id
        : typeof existingItem?.id === 'number'
          ? existingItem.id
          : null;
    const savedItem = {
      ...item,
      ...(cloudId == null
        ? {}
        : {
            id: cloudId,
            created_at: existingItem?.created_at || item.created_at,
          }),
      _syncStatus: 'pending',
      _syncError: null,
    };

    if (existingIndex === -1) {
      items = sortItems([savedItem, ...items]);
    } else {
      items = items.map((candidate) =>
        candidate._localId === savedItem._localId ? savedItem : candidate,
      );
    }

    queue = addQueueAction(queue, {
      id: makeId('action'),
      localId: savedItem._localId,
      cloudId: type !== 'create' ? cloudId : null,
      type,
      item: savedItem,
      createdAt: new Date().toISOString(),
    });
    await persist();
    notify();
    processPublishingQueue().catch(() => {});
    return savedItem;
  });
}

export async function createSavedPayload(payload) {
  await loadLocalState();
  const now = new Date().toISOString();
  const localId = makeId('item');
  return saveLocalItem(
    {
      id: localId,
      created_at: now,
      updated_at: now,
      payload,
      tags: [],
      _localId: localId,
    },
    'create',
  );
}

export function createSavedItem(text) {
  return createSavedPayload({ text });
}

export async function updateSavedItem(item, { text, tags, payload }) {
  await loadLocalState();
  return saveLocalItem(
    {
      ...item,
      updated_at: new Date().toISOString(),
      payload:
        payload === undefined
          ? text === undefined
            ? item.payload
            : { ...item.payload, text }
          : payload,
      tags: tags === undefined ? item.tags : tags,
    },
    'update',
  );
}

export async function deleteSavedItem(item) {
  await loadLocalState();
  return serialize(async () => {
    items = items.filter((candidate) => candidate._localId !== item._localId);
    queue = addQueueAction(queue, {
      id: makeId('action'),
      localId: item._localId,
      cloudId: item._syncStatus === 'synced' ? item.id : null,
      type: 'delete',
      createdAt: new Date().toISOString(),
    });
    await persist();
    notify();
    processPublishingQueue().catch(() => {});
  });
}
