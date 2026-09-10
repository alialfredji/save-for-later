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
