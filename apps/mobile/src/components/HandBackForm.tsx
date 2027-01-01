import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { FilterChips } from '@/components/FilterChips';
import { SaveFooter } from '@/components/SaveFooter';
import { ChoiceChips } from '@/components/ShopChips';
import { showToast } from '@/components/Toast';
import { Card, Input, Muted } from '@/components/ui';
import { handBack, useRefreshAfterHandBack } from '@/hooks/use-customer-returns';
import { useShifts } from '@/hooks/use-pos';
import { usePaymentModes } from '@/hooks/use-record-payment';
import { useSaveOnce } from '@/hooks/use-save-once';
import { handBackProblem, isCashMethod, type HandBackBody } from '@/lib/bill-return';
import { formatCurrency } from '@/lib/format';
import { useIsOnline } from '@/lib/network';
import { effectiveMethod, parseAmount, QUICK_METHODS } from '@/lib/payment-form';
import { colors, spacing, typography } from '@/theme';

const WORDS = {
  title: 'Hand money back',
  most: (amount: string) => `Up to ${amount} can be handed back out of this return’s credit.`,
  amount: 'Amount',
  method: 'Paid back by',
  till: 'Which till did the cash come from?',
  chooseTill: 'Choose which till the cash came from.',
  chooseMethod: 'Choose how it was paid back.',
  save: 'Record money handed back',
  saved: 'Recorded as handed back.',
  offline: 'You’re offline. Nothing can be recorded until you’re connected.',
  note: 'Give the money first, then record it here. This only records it.',
} as const;

/** Money given back to the customer for a posted return. The server decides how much may be, and records it once. */
export function HandBackForm({ returnId, shopId, most }: { returnId: string; shopId: string; most: number }) {
  const online = useIsOnline();
  const refresh = useRefreshAfterHandBack();
  const [amount, setAmount] = useState('');
  const [chosenMethod, setMethod] = useState('');
  const [shiftId, setShiftId] = useState('');
  const modes = usePaymentModes('customer').data ?? [];
  const method = effectiveMethod(chosenMethod, modes);
  const cash = isCashMethod(method, modes);
  const openShifts = useShifts(cash ? shopId : '', 'OPEN').data ?? [];

  const save = useSaveOnce<HandBackBody, { id: string }>({
    form: `customer-refund:${returnId}`,
    send: (body, key) => handBack(returnId, body, key),
    onSaved: () => {
      refresh();
      setAmount('');
      setShiftId('');
      save.again();
      showToast(WORDS.saved);
    },
  });

  // A save from an earlier visit that got no answer: the form shows what was sent.
  useEffect(() => {
    if (!save.unknown) return;
    const sent = save.unknown.body;
    setAmount(String(sent.amount));
    setMethod(sent.method);
    setShiftId(sent.posShiftId ?? '');
    // Once for each held save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [save.unknown?.firstSentAt]);

  const names = modes.length ? modes.map((mode) => mode.name) : QUICK_METHODS;
  const till = cash && openShifts.length > 1 ? openShifts : [];
  const picked = till.some((shift) => shift.id === shiftId) ? shiftId : '';
  // Never filled in by itself: an empty box must not record everything that is left.
  const problem = !online ? WORDS.offline : (handBackProblem(amount, most) ?? (!method ? WORDS.chooseMethod : till.length && !picked ? WORDS.chooseTill : null));
  const editable = !save.locked;

  function record() {
    const value = parseAmount(amount);
    if (value === null || !method || problem) return;
    void save.submit({ amount: value, method, ...(picked ? { posShiftId: picked } : {}) });
  }

  return (
    <Card>
      <Text style={styles.title}>{WORDS.title}</Text>
      <Muted>{WORDS.most(formatCurrency(most))}</Muted>
      <View style={styles.block}>
        <Input
          label={WORDS.amount}
          keyboardType="decimal-pad"
          value={amount}
          placeholder={most.toFixed(2)}
          editable={editable}
          onChangeText={(value) => {
            setAmount(value);
            save.clearRefusal();
          }}
        />
        <Text style={styles.label}>{WORDS.method}</Text>
        <FilterChips
          options={names.map((name) => ({ value: name, label: name }))}
          value={method}
          onChange={(value) => {
            if (!editable) return;
            setMethod(value);
            save.clearRefusal();
          }}
        />
        {till.length ? (
          <>
            <Text style={styles.label}>{WORDS.till}</Text>
            <ChoiceChips
              options={till.map((shift) => ({
                value: shift.id,
                label: [shift.posProfile?.name ?? 'Till', shift.openedByName].filter(Boolean).join(' · '),
              }))}
              value={shiftId}
              disabled={!editable}
              onChange={(value) => {
                setShiftId(value);
                save.clearRefusal();
              }}
            />
          </>
        ) : null}
        <Muted>{WORDS.note}</Muted>
      </View>
      <SaveFooter
        save={save}
        what="refund"
        label={WORDS.save}
        onSave={record}
        reason={problem}
        wrong={Boolean(amount) && online}
        disabled={!method}
        onStartOver={() => setAmount('')}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  block: { gap: spacing.sm, marginVertical: spacing.sm },
  label: { fontSize: typography.size.sm, color: colors.muted },
});
