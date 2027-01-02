import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Sheet } from '@/components/kit/Sheet';
import { Button } from '@/components/ui';
import type { SaveMode } from '@/lib/queued-form';
import type { OtherScan, ReceiptReview, ReviewRow } from '@/lib/receipt-form';
import { colors, radius, spacing, typography } from '@/theme';

/** Before a delivery is posted: what came, held against the order. It is the question, so nothing else is asked. */
export function ReceiptReviewSheet({ review, others, onLine, onSave, onClose }: {
  review: ReceiptReview;
  others: readonly OtherScan[];
  /** Goes to a line of the form. */
  onLine: (lineId: string) => void;
  onSave: (mode: SaveMode) => void;
  onClose: () => void;
}) {
  const { inFull, short, notCounted, needed } = review;
  return (
    <Sheet
      title="Check the delivery"
      onClose={onClose}
      footer={
        <View style={styles.foot}>
          <Button label="Save & Post" onPress={() => onSave('post')} />
          <Button label="Save draft" variant="secondary" onPress={() => onSave('draft')} />
          <Button label="Back" variant="ghost" onPress={onClose} />
        </View>
      }
    >
      <Text style={styles.text}>{`Came in full: ${inFull} ${inFull === 1 ? 'product' : 'products'}`}</Text>
      <Group title="Less than ordered" rows={short} onLine={onLine} />
      <Group title="Not counted: they stay open on the order" rows={notCounted} onLine={onLine} />
      <Group title="Needed before posting" rows={needed} onLine={onLine} />
      <Group title="Scanned, and not on this order: not saved" rows={others.map(({ code, label, quantity }) => ({ key: code, lineId: null, label, text: String(quantity) }))} onLine={onLine} />
      {others.length > 0 ? <Text style={styles.text}>Receive these on their own, without the order.</Text> : null}
    </Sheet>
  );
}

function Group({ title, rows, onLine }: { title: string; rows: readonly ReviewRow[]; onLine: (lineId: string) => void }) {
  if (rows.length === 0) return null;
  return (
    <View>
      <Text style={styles.title} accessibilityRole="header">{title}</Text>
      {rows.map(({ key, lineId, label, text }) => (lineId === null ? (
        <View key={key} style={styles.row} accessible accessibilityLabel={`${label}: ${text}`}><Row label={label} text={text} /></View>
      ) : (
        <Pressable key={key} onPress={() => onLine(lineId)} style={({ pressed }) => [styles.row, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`${label}: ${text}`} accessibilityHint="Goes to this line">
          <Row label={label} text={text} />
          <Ionicons name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>
      )))}
    </View>
  );
}

const Row = ({ label, text }: { label: string; text: string }) => (
  <View style={styles.words}>
    <Text style={styles.label}>{label}</Text>
    <Text style={styles.count}>{text}</Text>
  </View>
);

const styles = StyleSheet.create({
  foot: { flexGrow: 1, flexShrink: 1, flexBasis: '100%', gap: spacing.xs },
  title: { fontSize: typography.size.base, fontWeight: '700', color: colors.text, marginBottom: spacing.xs },
  text: { fontSize: typography.size.base, lineHeight: 20, color: colors.text },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48, paddingVertical: spacing.sm, borderRadius: radius.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  pressed: { backgroundColor: colors.pressed },
  words: { flex: 1, gap: 2 },
  label: { fontSize: typography.size.base, lineHeight: 20, color: colors.text },
  count: { fontSize: typography.size.base, lineHeight: 20, fontWeight: '600', color: colors.textSecondary },
});
