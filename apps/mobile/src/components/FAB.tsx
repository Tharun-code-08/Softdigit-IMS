import { Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, shadows } from '@/theme';

export function FAB({
  onPress,
  icon = 'add',
  label = 'Add',
}: {
  onPress: () => void;
  icon?: keyof typeof Ionicons.glyphMap;
  /** Read by screen readers; the button itself is icon-only. */
  label?: string;
}) {
  return (
    <Pressable style={styles.fab} onPress={onPress} accessibilityRole="button" accessibilityLabel={label}>
      <Ionicons name={icon} size={28} color="#fff" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fab: {
    position: 'absolute',
    right: 20,
    bottom: 24,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.fab,
  },
});
