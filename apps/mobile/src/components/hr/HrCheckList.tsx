import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { HrSheetText } from '@/components/hr/HrSheet';
import { colors, radius, spacing, typography } from '@/theme';

/** Any number of a few things, such as the days of a leave. */
export function HrCheckList({ label, options, value, onChange, error }: { label: string; options: readonly { value: string; text: string }[]; value: readonly string[]; onChange: (chosen: string[]) => void; error?: string }) {
  return (
    <View accessibilityLabel={label}>
      {options.map((option) => {
        const isOn = value.includes(option.value);
        return (
          <Pressable
            key={option.value}
            onPress={() => onChange(isOn ? value.filter((one) => one !== option.value) : [...value, option.value])}
            style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: isOn }}
          >
            <Ionicons name={isOn ? 'checkbox' : 'square-outline'} size={24} color={isOn ? colors.primary : colors.muted} />
            <Text style={styles.text}>{option.text}</Text>
          </Pressable>
        );
      })}
      {error ? <HrSheetText tone="problem">{error}</HrSheetText> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48, paddingVertical: spacing.sm, borderRadius: radius.md },
  pressed: { backgroundColor: colors.pressed },
  text: { flex: 1, fontSize: typography.size.md, color: colors.text },
});
