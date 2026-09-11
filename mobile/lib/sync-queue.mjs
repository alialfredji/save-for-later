export function addQueueAction(queue, action) {
  return [...queue, action];
}

export function completeQueueAction(queue, actionId, cloudId) {
  const completedAction = queue.find((action) => action.id === actionId);

  return queue
    .filter((action) => action.id !== actionId)
    .map((action) =>
      action.localId === completedAction?.localId && cloudId
        ? { ...action, cloudId }
        : action,
    );
}

export function hasPendingAction(queue, localId) {
  return queue.some((action) => action.localId === localId);
}

// One bounded pass: preserve each item's order, but isolate failures to that
// item. Read actions again before publishing because success/repair can replace
// cloud IDs while a prior request is in flight. Newly queued work waits for the
// next pass, and failed actions are retried by the existing retry timer.
export async function drainPublishingQueue({
  getQueue,
  publish,
  onSuccess,
  onFailure,
}) {
  const actionIds = getQueue().map((action) => action.id);
  const blockedLocalIds = new Set();

  for (const actionId of actionIds) {
    const action = getQueue().find((candidate) => candidate.id === actionId);
    if (!action || blockedLocalIds.has(action.localId)) continue;

    let cloudItem;
    try {
      cloudItem = await publish(action);
    } catch (error) {
      blockedLocalIds.add(action.localId);
      await onFailure(action, error);
      continue;
    }
    await onSuccess(action, cloudItem);
  }
}

function captureKey(item) {
  const capture = item?.payload?.capture;
  if (!capture?.captured_at || !capture?.submitted_url) {
    return null;
  }
  return `${capture.captured_at}|${capture.submitted_url}`;
}

function itemRank(item) {
  const states = { complete: 3, partial: 2, running: 1, pending: 0 };
  return states[item?.payload?.jobs?.enrichment?.state] ?? -1;
}

export function repairPendingCloudItems(items, queue, cloudItems) {
  let repairedItems = [...items];
  let repairedQueue = [...queue];

  for (const cloudItem of cloudItems) {
    const key = captureKey(cloudItem);
    const matches = repairedItems.filter(
      (item) =>
        item._syncStatus !== 'synced' &&
        ((typeof item.id === 'number' && item.id === cloudItem.id) ||
          (key && captureKey(item) === key)),
    );
    if (matches.length === 0) {
      continue;
    }

    const canonical = matches.sort((left, right) => {
      const rankDifference = itemRank(right) - itemRank(left);
      if (rankDifference !== 0) {
        return rankDifference;
      }
      return new Date(right.updated_at || 0) - new Date(left.updated_at || 0);
    })[0];
    const localIds = new Set(matches.map((item) => item._localId));

    repairedItems = [
      ...repairedItems.filter((item) => !localIds.has(item._localId)),
      {
        ...canonical,
        id: cloudItem.id,
        created_at: cloudItem.created_at,
        _syncStatus: 'pending',
      },
    ];
    repairedQueue = repairedQueue
      .filter(
        (action) => !localIds.has(action.localId) || action.type !== 'create',
      )
      .map((action) =>
        localIds.has(action.localId)
          ? {
              ...action,
              localId: canonical._localId,
              cloudId: cloudItem.id,
            }
          : action,
      );
  }

  return { items: repairedItems, queue: repairedQueue };
}
