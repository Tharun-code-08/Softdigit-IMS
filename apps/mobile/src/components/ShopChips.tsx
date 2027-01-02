import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, spacing, typography } from '@/theme';

/** Single-choice chips that wrap onto more lines, so every option stays visible. */
export function ChoiceChips<T extends string>({
  options,
  value,
  onChange,
  disabled,
  style,
}: {
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T | '';
  onChange: (value: T) => void;
  disabled?: boolean;
  style?: object;
}) {
  return (
    <View style={[styles.row, style]} accessibilityRole="radiogroup">
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            disabled={disabled}
            onPress={() => onChange(option.value)}
            hitSlop={2}
            style={({ pressed }) => [
              styles.chip,
              selected && styles.chipSelected,
              pressed && !selected && styles.chipPressed,
              disabled && styles.chipDisabled,
            ]}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected, disabled }}
          >
            <Text style={[styles.text, selected && styles.textSelected]} maxFontSizeMultiplier={typography.most.chip}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Single-choice row of shop chips. `exclude` hides one shop (e.g. the transfer's source). */
export function ShopChips({
  shops,
  value,
  onChange,
  exclude,
  disabled,
}: {
  shops: readonly { id: string; shopName: string }[];
  value: string;
  onChange: (shopId: string) => void;
  exclude?: string;
  disabled?: boolean;
}) {
  const visible = shops.filter((shop) => shop.id !== exclude);
  if (visible.length === 0) return <Text style={styles.empty}>No other shop available.</Text>;
  return (
    <ChoiceChips
      options={visible.map((shop) => ({ value: shop.id, label: shop.shopName }))}
      value={value}
      onChange={onChange}
      disabled={disabled}
    />
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.md },
  chip: {
    minHeight: 44,
    paddingHorizontal: spacing.base,
    justifyContent: 'center',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.fieldBorder,
    backgroundColor: colors.card,
  },
  chipSelected: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
  chipPressed: { backgroundColor: colors.borderLight },
  chipDisabled: { opacity: 0.6 },
  text: { fontSize: typography.size.base, color: colors.text },
  textSelected: { color: colors.primary, fontWeight: typography.weight.semibold as '600' },
  empty: { color: colors.muted, fontSize: typography.size.base, marginBottom: spacing.md },
});
