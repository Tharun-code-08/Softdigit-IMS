import { useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SerialPicker } from '@/components/SerialPicker';
import { serialProblem, serialsNeeded } from '@/lib/serials';
import { colors, radius, spacing, typography } from '@/theme';

/** On a line of a serial-numbered product: how many serials are in, and the picker (mobile 3.4, V1). */
export function SerialLineButton(props: {
  label: string;
  quantity: string | number;
  mode: 'in' | 'out';
  productId: string;
  shopId: string | undefined;
  value: string[];
  onChange: (serials: string[]) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const needed = serialsNeeded(props.quantity);
  const done = serialProblem(props.label, props.quantity, props.value) === null;
  return (
    <>
      <Pressable
        style={[styles.row, done ? styles.done : styles.todo]}
        onPress={() => setOpen(true)}
        disabled={props.disabled}
        accessibilityRole="button"
        accessibilityState={{ disabled: Boolean(props.disabled) }}
        accessibilityLabel={`Serial numbers for ${props.label}: ${props.value.length} of ${needed ?? '?'}`}
      >
        <Ionicons name={done ? 'checkmark-circle' : 'barcode-outline'} size={18} color={done ? colors.success : colors.warning} />
        <Text style={styles.text}>{`Serial numbers: ${props.value.length} of ${needed ?? '?'}`}</Text>
        {!props.disabled ? <Ionicons name="chevron-forward" size={16} color={colors.muted} /> : null}
      </Pressable>
      <SerialPicker {...props} visible={open} onClose={() => setOpen(false)} />
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48, paddingHorizontal: spacing.sm, borderRadius: radius.md, borderWidth: 1, marginBottom: spacing.sm },
  done: { borderColor: colors.success },
  todo: { borderColor: colors.warning },
  text: { flex: 1, fontSize: typography.size.base, color: colors.text },
});
