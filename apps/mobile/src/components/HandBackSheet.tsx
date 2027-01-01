import { StyleSheet, Text, View } from 'react-native';
import { FilterChips } from '@/components/FilterChips';
import { MarkedGroup, TextField } from '@/components/kit/Fields';
import { Sheet, SheetText } from '@/components/kit/Sheet';
import { SaveFooter } from '@/components/SaveFooter';
import { ChoiceChips } from '@/components/ShopChips';
import { Button } from '@/components/ui';
import type { HandBack } from '@/hooks/use-hand-back';
import { askToLeave, useLeaveGuard } from '@/hooks/use-leave-guard';
import { useShifts } from '@/hooks/use-pos';
import { usePaymentModes } from '@/hooks/use-record-payment';
import { useTyped } from '@/hooks/use-typed';
import { handBackProblem, isCashMethod } from '@/lib/bill-return';
import type { FieldErrors } from '@/lib/errors';
import { formatCurrency } from '@/lib/format';
import { stageOf } from '@/lib/kit/kept-form';
import { leaveQuestion } from '@/lib/kit/leave-rules';
import { STEP_OFFLINE } from '@/lib/kit/step-rules';
import { useIsOnline } from '@/lib/network';
import { effectiveMethod, parseAmount, QUICK_METHODS } from '@/lib/payment-form';
import { colors, spacing, typography } from '@/theme';

// The amount is never filled in by itself: an empty box must not record everything that is left.
const EMPTY = { amount: '', method: '', shiftId: '' };

/** Money given back to the customer for a posted return. The server decides how much may be, and records it once. */
export function HandBackSheet({ returnNumber, shopId, most, handBack: { save, close } }: { returnNumber: string; shopId: string; /** What the server says can still be handed back. */ most: number; handBack: HandBack }) {
  const isOnline = useIsOnline();
  const form = useTyped(() => EMPTY);
  const { amount, method: chosen, shiftId } = form.values;
  const modes = usePaymentModes('customer').data ?? [];
  const method = effectiveMethod(chosen, modes);
  const isCash = isCashMethod(method, modes);
  const openShifts = useShifts(isCash ? shopId : '', 'OPEN').data ?? [];
  const names = modes.length > 0 ? modes.map(({ name }) => name) : QUICK_METHODS;
  const tills = isCash && openShifts.length > 1 ? openShifts : [];
  const till = tills.some(({ id }) => id === shiftId) ? shiftId : '';

  const question = leaveQuestion({ isTyped: form.isChanged, stage: stageOf(save.phase), keepsDraft: false, keepsSent: true });
  const ask = () => askToLeave(question, () => undefined);
  useLeaveGuard(question, ask);

  const set = (more: Parameters<typeof form.set>[0]) => {
    save.clearRefusal();
    form.set(more);
  };

  function record() {
    const value = parseAmount(amount);
    const wrongAmount = handBackProblem(amount, most);
    const wrong: FieldErrors = {
      ...(wrongAmount ? { amount: wrongAmount } : {}),
      ...(method ? {} : { method: 'Choose how it was paid back' }),
      ...(tills.length > 0 && !till ? { shiftId: 'Choose which till the cash came from' } : {}),
    };
    if (Object.keys(wrong).length > 0 || value === null) return form.mark(wrong);
    void save.submit({ amount: value, method, ...(till ? { posShiftId: till } : {}) });
  }

  async function leave() {
    if (save.busy || !(await ask())) return;
    save.clearRefusal();
    close();
  }

  return (
    <Sheet
      title="Hand money back"
      subtitle={returnNumber}
      busy={save.busy}
      looks={form.looks}
      onClose={() => void leave()}
      footer={
        <View style={styles.foot}>
          <SaveFooter save={save} what="refund" label="Record money handed back" onSave={record} reason={isOnline ? null : STEP_OFFLINE} onStartOver={() => form.restart(EMPTY)} />
          <Button label="Back" variant="ghost" onPress={() => void leave()} disabled={save.busy} />
        </View>
      }
    >
      <SheetText>{`Up to ${formatCurrency(most)} can be handed back out of this return’s credit. Give the money first, then record it here.`}</SheetText>
      <TextField label="Amount" {...form.field('amount')} onChange={(text) => set({ amount: text })} keyboardType="decimal-pad" placeholder={most.toFixed(2)} disabled={save.locked} />
      <MarkedGroup error={form.field('method').error}>
        <Text style={styles.label}>Paid back by</Text>
        <FilterChips options={names.map((name) => ({ value: name, label: name }))} value={method} onChange={(name) => (save.locked ? undefined : set({ method: name }))} />
      </MarkedGroup>
      {tills.length > 0 ? (
        <MarkedGroup error={form.field('shiftId').error}>
          <Text style={styles.label}>Which till did the cash come from?</Text>
          <ChoiceChips
            options={tills.map(({ id, posProfile, openedByName }) => ({ value: id, label: [posProfile?.name ?? 'Till', openedByName].filter(Boolean).join(' · ') }))}
            value={till}
            disabled={save.locked}
            onChange={(id) => set({ shiftId: id })}
          />
        </MarkedGroup>
      ) : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  foot: { flexGrow: 1, flexShrink: 1, flexBasis: '100%', gap: spacing.xs },
  label: { fontSize: typography.size.sm, fontWeight: '600', color: colors.textSecondary, marginBottom: 6 },
});
