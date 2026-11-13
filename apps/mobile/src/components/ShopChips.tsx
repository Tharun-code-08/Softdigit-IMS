import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Shop } from '@/hooks/use-shops';
import { colors, spacing, typography } from '@/theme';

/** Single-choice row of shop chips. `exclude` hides one shop (e.g. the transfer's source). */
export function ShopChips({
  shops,
  value,
  onChange,
  exclude,
  disabled,
}: {
  shops: Shop[];
  value: string;
  onChange: (shopId: string) => void;
  exclude?: string;
  disabled?: boolean;
}) {
  const visible = shops.filter((shop) => shop.id !== exclude);
  if (visible.length === 0) return <Text style={styles.empty}>No other shop available.</Text>;
  return (
    <View style={styles.row} accessibilityRole="radiogroup">
      {visible.map((shop) => {
        const selected = shop.id === value;
        return (
          <Pressable
            key={shop.id}
            disabled={disabled}
            onPress={() => onChange(shop.id)}
            style={[styles.chip, selected && styles.chipSelected, disabled && styles.chipDisabled]}
            accessibilityRole="radio"
            accessibilityState={{ selected, disabled }}
          >
            <Text style={[styles.text, selected && styles.textSelected]}>{shop.shopName}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: {
    minHeight: 44,
    paddingHorizontal: spacing.base,
    justifyContent: 'center',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  chipSelected: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
  chipDisabled: { opacity: 0.6 },
  text: { fontSize: typography.size.base, color: colors.text },
  textSelected: { color: colors.primary, fontWeight: typography.weight.semibold as '600' },
  empty: { color: colors.muted, fontSize: typography.size.base },
});
