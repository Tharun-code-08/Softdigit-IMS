import { useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { HrButtons, HrStatuses, HrText } from '@/components/hr/HrParts';
import { HrTickBox } from '@/components/hr/HrRunParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { Button, Card, Muted } from '@/components/ui';
import { SETTLE_LABEL, type Settled } from '@/lib/hr/bank-pay';
import { hrRouteFor } from '@/lib/hr/hr-links';
import { openHrAddress } from '@/lib/hr/open-page';
import { isOpen, madeLines, openLines, PAYMENT_STATE, STEP_LABEL, type PaymentLine, type PaymentStep } from '@/lib/hr/payment-text';
import { rupees } from '@/lib/hr/payroll-format';
import type { PaymentFile, RunPayment } from '@/lib/hr/run-types';
import { colors, radius, spacing, typography } from '@/theme';

const Line = ({ line: { tone, text } }: { line: PaymentLine }) =>
  (tone === 'plain' || tone === 'muted' ? <HrText tone={tone}>{text}</HrText> : <HrSheetText tone={tone}>{text}</HrSheetText>);

type Props = {
  payment: RunPayment;
  files: readonly PaymentFile[];
  /** Left out: this person can do nothing with it together with others. */
  tick?: { isOn: boolean; onChange: (isOn: boolean) => void };
  /** What can be done with this one alone. */
  steps: readonly PaymentStep[];
  /** What the Owner can say of it about the bank. */
  settles: readonly Settled[];
  isBlocked: boolean;
  onStep: (step: PaymentStep) => void;
  onSettle: (as: Settled) => void;
  /** Pages about the person, by their address on the website. */
  links: readonly { label: string; to: string }[];
};

/** One payment of a run: who, how much and to where, or how it was paid. A tap shows what can be done with it. */
export function HrPaymentItem({ payment, files, tick, steps, settles, isBlocked, onStep, onSettle, links }: Props) {
  const [isUnfolded, setUnfolded] = useState(false);
  const { employee: { name, employeeCode }, amount, state } = payment;
  const lines = isOpen(payment) ? openLines(payment, files) : madeLines(payment, files);
  return (
    <Card style={[styles.card, tick?.isOn && styles.ticked]}>
      <View style={styles.row}>
        {tick ? <HrTickBox label={`${name}, ${rupees(amount)}`} isOn={tick.isOn} disabled={isBlocked} onChange={tick.onChange} /> : null}
        <Pressable onPress={() => setUnfolded((now) => !now)} style={({ pressed }) => [styles.open, pressed && styles.pressed]} accessibilityRole="button" accessibilityState={{ expanded: isUnfolded }} accessibilityHint="Shows what can be done with this payment">
          <View style={styles.main}>
            <View style={styles.head}>
              <View style={styles.words}>
                <Text style={styles.name}>{name}</Text>
                <Muted>{employeeCode}</Muted>
              </View>
              <Text style={styles.amount}>{rupees(amount)}</Text>
            </View>
            {isOpen(payment) ? null : <HrStatuses statuses={[PAYMENT_STATE[state]]} />}
            {lines.map((line, at) => <Line key={at} line={line} />)}
          </View>
          <Ionicons name={isUnfolded ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} style={styles.chevron} />
        </Pressable>
      </View>
      {isUnfolded ? (
        <HrButtons>
          {steps.map((step) => <Button key={step} label={STEP_LABEL[step]} variant="secondary" size="sm" fullWidth={false} disabled={isBlocked} accessibilityLabel={`${STEP_LABEL[step]}: ${name}`} onPress={() => onStep(step)} />)}
          {settles.map((as) => <Button key={as} label={SETTLE_LABEL[as]} variant="secondary" size="sm" fullWidth={false} disabled={isBlocked} accessibilityLabel={`${SETTLE_LABEL[as]}: ${name}`} onPress={() => onSettle(as)} />)}
          {links.map(({ label, to }) => (
            <Button key={label} label={hrRouteFor(to) ? label : `${label}, on the website`} variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`${label}: ${name}`} onPress={() => openHrAddress(to)} />
          ))}
        </HrButtons>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: 0, gap: spacing.sm },
  ticked: { borderColor: colors.primary },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs },
  open: { flex: 1, flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs, minHeight: 44, borderRadius: radius.md },
  main: { flex: 1, gap: spacing.xs },
  pressed: { backgroundColor: colors.pressed },
  // With large text the amount goes below the name instead of squeezing it.
  head: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: spacing.md, rowGap: 2 },
  words: { flexGrow: 1, flexShrink: 1, flexBasis: 130 },
  name: { fontSize: typography.size.md, fontWeight: '600', color: colors.text },
  amount: { marginLeft: 'auto', fontSize: typography.size.md, fontWeight: '700', color: colors.text, textAlign: 'right' },
  chevron: { marginTop: 2 },
});
