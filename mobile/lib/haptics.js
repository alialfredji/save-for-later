import * as Haptics from 'expo-haptics';

let lastFeedback = 0;

function emit(callback) {
  const now = Date.now();
  if (now - lastFeedback < 70) return;
  lastFeedback = now;
  callback().catch(() => {});
}

export function selectionHaptic() {
  emit(() => Haptics.selectionAsync());
}

export function impactHaptic() {
  emit(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light));
}

export function successHaptic() {
  emit(() =>
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
  );
}
