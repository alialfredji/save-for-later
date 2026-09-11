import { normalizeSavedItem, validateSavedItem } from './saved-item.mjs';

export const STORAGE_VERSION = 2;
export const ITEMS_KEY = `saved-items:v${STORAGE_VERSION}`;
export const QUEUE_KEY = `saved-items-publishing-queue:v${STORAGE_VERSION}`;
export const MIGRATION_KEY = `saved-items:migration:v${STORAGE_VERSION}`;
export const LEGACY_ITEMS_KEY = 'saved-items:v1';
export const LEGACY_QUEUE_KEY = 'saved-items-publishing-queue:v1';
export const RECOVERY_ITEMS_KEY = 'saved-items:recovery:v1-to-v2:items';
export const RECOVERY_QUEUE_KEY = 'saved-items:recovery:v1-to-v2:queue';

function failedRecord(record, error) {
  let normalized;
  try {
    normalized = normalizeSavedItem(record);
  } catch {
    const failureId = `migration-failed-${Date.now()}`;
    normalized = {
      id: failureId,
      _localId: failureId,
      itemType: 'note',
      platform: null,
      sourceUrl: null,
      canonicalUrl: null,
      platformItemId: null,
      annotation:
        'A local record could not be migrated. Recovery data is preserved.',
      payload: { schemaVersion: 1 },
      tags: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  }
  return {
    ...normalized,
    processStatus:
      normalized.processStatus === 'complete' ? 'partial' : 'failed',
    payload: {
      ...normalized.payload,
      processing: {
        ...normalized.payload.processing,
        processorVersion: 1,
        attempts: normalized.payload.processing?.attempts || 0,
        issues: [
          ...(normalized.payload.processing?.issues || []),
          {
            stage: 'local_cache_migration',
            code: 'LEGACY_RECORD_INVALID',
            message: error.message,
            retryable: false,
          },
        ],
      },
    },
  };
}

export function migrateLocalState(legacyItems, legacyQueue) {
  const itemByLocalId = new Map();
  const items = (Array.isArray(legacyItems) ? legacyItems : []).map(
    (record) => {
      try {
        if (!record || typeof record !== 'object') {
          throw new Error('record is not an object');
        }
        const normalized = normalizeSavedItem(record);
        const issues = validateSavedItem(normalized);
        if (issues.length) throw new Error(issues.join(', '));
        itemByLocalId.set(record._localId, normalized);
        return normalized;
      } catch (error) {
        const failed = failedRecord(record, error);
        itemByLocalId.set(record?._localId, failed);
        return failed;
      }
    },
  );

  const queue = (Array.isArray(legacyQueue) ? legacyQueue : []).map(
    (action) => {
      let item = itemByLocalId.get(action?.localId);
      if (action?.item) {
        try {
          item = normalizeSavedItem(action.item);
        } catch (error) {
          item = failedRecord(action.item, error);
        }
      }
      return { ...action, item };
    },
  );
  return { items, queue };
}

export async function migrateStoredState(storage) {
  const values = Object.fromEntries(
    await storage.multiGet([
      MIGRATION_KEY,
      ITEMS_KEY,
      QUEUE_KEY,
      LEGACY_ITEMS_KEY,
      LEGACY_QUEUE_KEY,
    ]),
  );
  if (values[MIGRATION_KEY]) {
    return {
      items: values[ITEMS_KEY] ? JSON.parse(values[ITEMS_KEY]) : [],
      queue: values[QUEUE_KEY] ? JSON.parse(values[QUEUE_KEY]) : [],
    };
  }

  const legacyItems = values[LEGACY_ITEMS_KEY]
    ? JSON.parse(values[LEGACY_ITEMS_KEY])
    : [];
  const legacyQueue = values[LEGACY_QUEUE_KEY]
    ? JSON.parse(values[LEGACY_QUEUE_KEY])
    : [];
  const migrated = migrateLocalState(legacyItems, legacyQueue);
  await storage.multiSet([
    [RECOVERY_ITEMS_KEY, values[LEGACY_ITEMS_KEY] || '[]'],
    [RECOVERY_QUEUE_KEY, values[LEGACY_QUEUE_KEY] || '[]'],
    [ITEMS_KEY, JSON.stringify(migrated.items)],
    [QUEUE_KEY, JSON.stringify(migrated.queue)],
    [MIGRATION_KEY, new Date().toISOString()],
  ]);
  return migrated;
}
