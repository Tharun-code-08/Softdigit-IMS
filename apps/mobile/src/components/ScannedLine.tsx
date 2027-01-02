import { useEffect, useRef } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, View, type TextInputInstance } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Button, Input } from '@/components/ui';
import { parseQuantity } from '@/lib/quantity';
import { RECEIPT_LINE_WORDS } from '@/lib/receipt-words';
import { addQuantity } from '@/lib/scan-add';
import { colors, radius, spacing, typography } from '@/theme';

/** The line that was scanned last, over the camera: of many equal pieces one is scanned, and the number typed. */
export function ScannedLine({ label, count, quantity, rest, note, fieldLabel = RECEIPT_LINE_WORDS.quantityOf(label), onChange, onAllCame, onTyping }: {
  label: string;
  /** "12 of 24 BAG" */
  count: string;
  quantity: string;
  /** How many more can come on this line. Left out: as many as there are. */
  rest?: number;
  /** What it still needs, or why the number cannot be right. */
  note?: string | null;
  /** The name of the number for a screen reader, where nothing is received. */
  fieldLabel?: string;
  onChange: (quantity: string) => void;
  /** Left out where nobody knows how many are to come. */
  onAllCame?: () => void;
  /** The number has the keyboard: the camera waits then. The same function each time. */
  onTyping: (isTyping: boolean) => void;
}) {
  const field = useRef<TextInputInstance>(null);
  useEffect(() => {
    // The back button puts the keyboard away and leaves the field as it is, so the camera would go on waiting.
    const hidden = Keyboard.addListener('keyboardDidHide', () => field.current?.blur());
    return () => {
      hidden.remove();
      // A field that goes while it is typed in does not say so.
      onTyping(false);
    };
  }, [onTyping]);
  const now = parseQuantity(quantity) || 0;
  const step = (by: number) => {
    const next = addQuantity(now, by);
    onChange(next > 0 ? String(next) : '');
  };
  return (
    <View style={styles.card}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.count} accessibilityLiveRegion="polite">{count}</Text>
      <View style={styles.row}>
        <Step icon="remove" name={RECEIPT_LINE_WORDS.oneLess(label)} isOff={now <= 0} onPress={() => step(-1)} />
        <View style={styles.field}>
          <Input
            ref={field}
            style={styles.input}
            keyboardType="decimal-pad"
            selectTextOnFocus
            value={quantity}
            onChangeText={onChange}
            onFocus={() => onTyping(true)}
            onBlur={() => onTyping(false)}
            accessibilityLabel={fieldLabel}
          />
        </View>
        <Step icon="add" name={RECEIPT_LINE_WORDS.oneMore(label)} isOff={rest !== undefined && rest < 1} onPress={() => step(1)} />
        {onAllCame ? <Button label={RECEIPT_LINE_WORDS.allCame} variant="secondary" fullWidth={false} disabled={rest !== undefined && rest <= 0} onPress={onAllCame} accessibilityLabel={RECEIPT_LINE_WORDS.allCameOf(label)} /> : null}
      </View>
      {note ? <Text style={styles.note} accessibilityLiveRegion="polite">{note}</Text> : null}
    </View>
  );
}

function Step({ icon, name, isOff, onPress }: { icon: 'add' | 'remove'; name: string; isOff: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={isOff} style={({ pressed }) => [styles.step, pressed && styles.pressed, isOff && styles.off]} accessibilityRole="button" accessibilityLabel={name} accessibilityState={{ disabled: isOff }}>
      <Ionicons name={icon} size={22} color={colors.primary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.xs, padding: spacing.md, borderRadius: radius.lg, backgroundColor: colors.card },
  label: { fontSize: typography.size.md, fontWeight: '600', color: colors.text },
  count: { fontSize: typography.size.base, color: colors.textSecondary },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  field: { flexGrow: 1, flexShrink: 1, flexBasis: 72 },
  input: { marginBottom: 0, textAlign: 'center' },
  step: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.fieldBorder, borderRadius: radius.md },
  pressed: { backgroundColor: colors.pressed },
  off: { opacity: 0.5 },
  note: { fontSize: typography.size.sm, lineHeight: 18, color: colors.warning },
});
