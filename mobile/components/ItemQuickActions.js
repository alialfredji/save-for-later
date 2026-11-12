import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';
import { HapticPressable as Pressable } from './HapticPressable';
import { adaptiveColor, useThemedStyles } from '../lib/theme';

export default function ItemQuickActions({
  onMove,
  onOpenOriginal,
  onCopyId,
  onDelete,
}) {
  const styles = useThemedStyles(baseStyles);
  const actions = [
    { label: 'Move to list', icon: 'folder-outline', onPress: onMove },
    ...(onOpenOriginal
      ? [
          {
            label: 'Open original',
            icon: 'open-outline',
            onPress: onOpenOriginal,
          },
        ]
      : []),
    { label: 'Copy item ID', icon: 'copy-outline', onPress: onCopyId },
    {
      label: 'Delete',
      icon: 'trash-outline',
      onPress: onDelete,
      destructive: true,
    },
  ];

  return (
    <View style={styles.row}>
      {actions.map(({ label, icon, onPress, destructive }) => (
        <Pressable
          key={label}
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={onPress}
          style={({ pressed }) => [styles.button, pressed && styles.pressed]}
        >
          <Ionicons
            name={icon}
            size={18}
            color={adaptiveColor(destructive ? '#a63d36' : '#555552')}
          />
          <Text style={[styles.label, destructive && styles.destructive]}>
            {label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const baseStyles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 8 },
  button: {
    flexGrow: 1,
    flexBasis: 64,
    minHeight: 48,
    padding: 6,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderRadius: 8,
    backgroundColor: adaptiveColor('#ededeb'),
  },
  label: {
    color: adaptiveColor('#555552'),
    fontSize: 11,
    fontWeight: '600',
    textAlign: 'center',
  },
  destructive: { color: adaptiveColor('#a63d36') },
  pressed: { opacity: 0.6 },
});
