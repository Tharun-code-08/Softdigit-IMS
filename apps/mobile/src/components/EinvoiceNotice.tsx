import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { confirmAction } from '@/components/ConfirmSheet';
import { einvoiceNotice, type EinvoiceSummary } from '@/lib/einvoice';
import { colors, radius, spacing, typography } from '@/theme';

/** On a bill whose e-invoice number is not there: say so before it is handed over. Renders nothing otherwise. */
export function EinvoiceNoticeCard({ einvoice }: { einvoice: EinvoiceSummary | null | undefined }) {
  const notice = einvoiceNotice(einvoice);
  if (!notice) return null;
  return (
    <View style={styles.card} accessibilityRole="alert">
      <View style={styles.head}>
        <Ionicons name="warning-outline" size={20} color={colors.warning} />
        <Text style={styles.title}>{notice.title}</Text>
      </View>
      <Text style={styles.text}>{notice.message}</Text>
    </View>
  );
}

/** Asked before a bill is shared, sent or printed. True at once when there is nothing to warn about. */
export function confirmWithoutEinvoice(einvoice: EinvoiceSummary | null | undefined): Promise<boolean> {
  const notice = einvoiceNotice(einvoice);
  if (!notice) return Promise.resolve(true);
  return confirmAction({ title: notice.title, message: `${notice.message} Go on anyway?`, confirmLabel: 'Go on', cancelLabel: 'Wait', icon: 'warning-outline' });
}

const styles = StyleSheet.create({
  card: { gap: spacing.xs, padding: spacing.md, marginBottom: spacing.md, borderRadius: radius.lg, backgroundColor: colors.warningLight },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: { flex: 1, fontSize: typography.size.base, fontWeight: '700', color: colors.text },
  text: { fontSize: typography.size.sm, color: colors.text, lineHeight: 19 },
});
