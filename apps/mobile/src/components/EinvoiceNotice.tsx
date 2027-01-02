import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { confirmAction } from '@/components/ConfirmSheet';
import { DetailField } from '@/components/DetailField';
import { Section } from '@/components/kit/Parts';
import { Button, Muted } from '@/components/ui';
import { einvoiceNotice, hasPortalNumber, type EinvoiceSummary } from '@/lib/einvoice';
import { instantText } from '@/lib/format';
import { colors, radius, spacing, typography } from '@/theme';

/** On a bill whose e-invoice number is not there: say so before it is handed over. Renders nothing otherwise. `again`: asks the portal once more, for whoever may. */
export function EinvoiceNoticeCard({ einvoice, again }: { einvoice: EinvoiceSummary | null | undefined; again?: { onPress: () => void; isBusy: boolean; disabled: boolean } | null }) {
  const notice = einvoiceNotice(einvoice);
  if (!notice) return null;
  return (
    <View style={styles.card} accessibilityRole="alert">
      <View style={styles.head}>
        <Ionicons name="warning-outline" size={20} color={colors.warning} />
        <Text style={styles.title}>{notice.title}</Text>
      </View>
      <Text style={styles.text}>{notice.message}</Text>
      {again ? <Button label="Ask the portal again" variant="secondary" size="sm" fullWidth={false} onPress={again.onPress} loading={again.isBusy} disabled={again.disabled} /> : null}
    </View>
  );
}

/** The number that the portal has given a bill. The code to scan is on the PDF. */
export function EinvoiceNumberCard({ einvoice }: { einvoice: EinvoiceSummary | null | undefined }) {
  if (!einvoice?.irn || !hasPortalNumber(einvoice)) return null;
  const { irn, ackNumber, ackDate } = einvoice;
  return (
    <Section title="E-invoice">
      {ackNumber ? <DetailField label="Acknowledgement number" value={ackNumber} /> : null}
      {ackDate ? <DetailField label="Acknowledged on" value={instantText(ackDate)} /> : null}
      <Muted>E-invoice number (IRN). Hold it to copy it.</Muted>
      <Text selectable style={styles.number}>{irn}</Text>
    </Section>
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
  number: { fontSize: typography.size.base, lineHeight: 20, color: colors.text, fontVariant: ['tabular-nums'] },
});
