import { useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, type LayoutChangeEvent, type ScrollViewInstance } from 'react-native';
import { colors, radius, spacing, typography } from '@/theme';
import { humanizeCode } from '@/lib/format';

/**
 * One row of filter chips (scrolls sideways when it does not fit), the same on
 * every list: All · Draft · Posted, product categories, and so on.
 */
export function FilterChips({
  options,
  value,
  onChange,
  keepsChosenInView = false,
}: {
  /** Values; '' or 'ALL' means no filter. Labels are derived unless given. */
  options: Array<string | { value: string; label: string }>;
  value: string;
  onChange: (value: string) => void;
  /** For a row longer than the screen whose chips are pages of their own: the one that is open could stand outside of it. */
  keepsChosenInView?: boolean;
}) {
  const row = useRef<ScrollViewInstance>(null);
  const { width } = useWindowDimensions();
  const showChosen = ({ nativeEvent: { layout } }: LayoutChangeEvent) => row.current?.scrollTo({ x: Math.max(0, layout.x - (width - layout.width) / 2), animated: false });
  return (
    <ScrollView ref={row} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row} style={styles.scroll}>
      {options.map((o) => {
        const v = typeof o === 'string' ? o : o.value;
        const label = typeof o === 'string' ? (v === '' || v === 'ALL' ? 'All' : humanizeCode(v)) : o.label;
        const selected = v === value;
        return (
          <Pressable
            key={v || 'all'}
            onPress={() => onChange(v)}
            onLayout={keepsChosenInView && selected ? showChosen : undefined}
            hitSlop={{ top: 4, bottom: 4 }}
            style={({ pressed }) => [styles.chip, selected && styles.chipSelected, pressed && !selected && styles.chipPressed]}
            accessibilityRole="button"
            accessibilityLabel={`Show ${label.toLowerCase()}`}
            accessibilityState={{ selected }}
          >
            <Text style={[styles.text, selected && styles.textSelected]}>{label}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  // Never squeezed by a list below it in a column (seen on Notifications: the chips were cut in half).
  scroll: { flexGrow: 0, flexShrink: 0 },
  row: { gap: spacing.sm, paddingBottom: spacing.md },
  chip: {
    height: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    justifyContent: 'center',
  },
  chipSelected: { backgroundColor: colors.primaryLight, borderColor: colors.primary },
  chipPressed: { backgroundColor: colors.pressed },
  text: { fontSize: typography.size.sm, color: colors.textSecondary, fontWeight: '500' },
  textSelected: { color: colors.primaryText, fontWeight: '600' },
});
