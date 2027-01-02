import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { MenuSheet } from '@/components/kit/MenuSheet';
import { colors, radius, spacing, typography } from '@/theme';
import { haptics } from '@/lib/haptics';

export type SelectOption = { value: string; label: string; description?: string };

/** Bottom sheet with a single-choice list (e.g. which shop to show). */
export function SelectSheet({
  visible,
  title,
  options,
  value,
  onSelect,
  onClose,
}: {
  visible: boolean;
  title: string;
  options: SelectOption[];
  value: string;
  onSelect: (value: string) => void;
  onClose: () => void;
}) {
  return (
    <MenuSheet visible={visible} title={title} listRole="radiogroup" onClose={onClose}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value || 'all'}
            onPress={() => {
              haptics.tap();
              onSelect(option.value);
              onClose();
            }}
            style={({ pressed }) => [styles.option, pressed && styles.optionPressed]}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected }}
          >
            <View style={styles.optionText}>
              <Text style={[styles.optionLabel, selected && styles.optionLabelSelected]}>{option.label}</Text>
              {option.description ? <Text style={styles.optionDescription}>{option.description}</Text> : null}
            </View>
            {selected ? <Ionicons name="checkmark" size={20} color={colors.primaryText} /> : null}
          </Pressable>
        );
      })}
    </MenuSheet>
  );
}

const styles = StyleSheet.create({
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 52,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
  },
  optionPressed: { backgroundColor: colors.pressed },
  optionText: { flex: 1 },
  optionLabel: { fontSize: typography.size.md, color: colors.text },
  optionLabelSelected: { fontWeight: '600', color: colors.primaryText },
  optionDescription: { fontSize: typography.size.sm, color: colors.muted, marginTop: 2 },
});
