import { Pressable } from 'react-native';
import { impactHaptic, selectionHaptic } from '../lib/haptics';

export function HapticPressable({ haptic = 'selection', onPress, ...props }) {
  return (
    <Pressable
      {...props}
      onPress={
        onPress
          ? (event) => {
              if (haptic === 'impact') impactHaptic();
              else selectionHaptic();
              onPress(event);
            }
          : undefined
      }
    />
  );
}
