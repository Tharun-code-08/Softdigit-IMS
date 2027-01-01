import { useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { DetailField } from '@/components/DetailField';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { MoneyField } from '@/components/kit/Fields';
import { NotUpToDate, Section, Statuses, Words } from '@/components/kit/Parts';
import { StepNotes } from '@/components/kit/StepNotes';
import { PermissionGate } from '@/components/PermissionGate';
import { CashCountSheet } from '@/components/pos/CashCountSheet';
import { Button, EmptyState, Muted, Screen } from '@/components/ui';
import { useActionContext, useActions } from '@/hooks/use-actions';
import { askToLeave, useLeaveGuard } from '@/hooks/use-leave-guard';
import { closeShift, openShift, rereadOpenShifts, rereadShift, shiftOf, useRefreshShifts, useShifts, useTills, type Shift } from '@/hooks/use-pos';
import { usePulled } from '@/hooks/use-pulled';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useStep } from '@/hooks/use-step';
import { useTyped } from '@/hooks/use-typed';
import { formatMoney } from '@/lib/format';
import { closedAs, OPEN_SHIFT, openedAs, POS_SHIFT_ACTIONS, type TillFacts } from '@/lib/kit/actions/pos-shift';
import { companyToday, timeOn } from '@/lib/kit/clock';
import { documentStatus } from '@/lib/kit/document-status';
import { leaveQuestion } from '@/lib/kit/leave-rules';
import type { StepRules } from '@/lib/kit/step-rules';
import { READ_ONLY_MESSAGE } from '@/lib/plan-wording';
import { cashOf, openingProblems, type CountBody } from '@/lib/pos/cash-count';
import { countedText } from '@/lib/pos/closing-rules';
import { methodLabel, tillRefusal, tillShop } from '@/lib/pos/till';
import { spacing } from '@/theme';

/**
 * The shift of a till: it is opened with the cash in the drawer, shows what was taken and the cash that is expected, and is closed with a count. Once none is open
 * the page leads on to closing the day.
 */
export default function ShiftScreen() {
  const asked = useLocalSearchParams<{ shopId?: string; tillId?: string }>();
  const scope = useShopScope();
  const shopId = tillShop(asked.shopId ?? '', scope.shops, scope.shopId);
  const tillId = asked.tillId || null;
  const queryClient = useQueryClient();
  const now = useActionContext();
  const refresh = useRefreshShifts();
  const till = useTills(shopId).data?.find(({ id }) => id === tillId) ?? null;
  const shifts = useShifts(shopId, 'OPEN');
  const shift = shiftOf(shifts.data, tillId);
  const { pulled, pull } = usePulled(shifts.refetch);

  /** The till with its open shift, for opening one: there is no record of a shift yet. */
  const tillWith = (open: Shift | null): TillFacts => ({ id: tillId ?? shopId, shift: open });
  const opening = useStep<TillFacts>({ record: tillWith(shift), reread: async () => tillWith(shiftOf(await rereadOpenShifts(queryClient, shopId), tillId)), onChanged: refresh });

  const [counting, setCounting] = useState<{ shift: Shift; rules: StepRules<Shift> } | null>(null);
  /** The one that was counted: it is no longer among the open ones when a lost answer is looked up. */
  const counted = useRef('');
  const closing = useStep<Shift>({ record: shift, reread: () => rereadShift(queryClient, shopId, counted.current), onChanged: refresh });
  const { main: close } = useActions(POS_SHIFT_ACTIONS, shift);

  const form = useTyped(() => ({ opening: '' }));
  const question = leaveQuestion({ isTyped: form.isChanged && shift === null, stage: opening.busy ? 'sending' : 'open', keepsDraft: false, keepsSent: false });
  useLeaveGuard(question, () => askToLeave(question, () => undefined));

  const isBusy = opening.busy !== null || closing.busy !== null;
  // Every shop without tills of its own has a counter by that name.
  const shop = scope.shops.length > 1 ? scope.shops.find(({ id }) => id === shopId)?.shopName : undefined;
  const name = [till?.name ?? 'Shop counter', shop].filter(Boolean).join(' · ');
  const mayOpen = now.can('shop:write') && !now.isReadOnly;

  async function open() {
    const problems = openingProblems(form.values);
    if (Object.keys(problems).length > 0) return form.mark(problems);
    const cash = cashOf(form.values.opening) ?? 0;
    closing.clear();
    const { end } = await opening.take(tillWith(null), { id: 'open', rules: { ...OPEN_SHIFT, stands: openedAs(cash, now.me.id) }, send: (headers) => openShift(shopId, tillId, cash, headers) });
    if (end === 'done') form.restart({ opening: '' });
  }

  function startCounting() {
    if (!shift || !close?.step) return;
    opening.clear();
    closing.clear();
    // Typed for a shift that is open by now, also where that was found out later.
    form.restart({ opening: '' });
    setCounting({ shift, rules: close.step });
  }

  function count(one: Shift, rules: StepRules<Shift>, body: CountBody) {
    counted.current = one.id;
    return closing.take(one, {
      id: 'close',
      rules: { ...rules, stands: closedAs(body.actualCash, now.me.id) },
      send: (headers) => closeShift(one.id, body, headers),
      said: (closed) => `Shift closed. ${countedText(closed, '')}`,
    });
  }

  const hasNotes = [opening, closing].some(({ refusal, other, unknown }) => refusal !== null || other !== null || unknown !== null);
  const button = !shifts.data ? null : shift ? (
    close ? <Button label={close.label} icon={close.icon} onPress={startCounting} loading={closing.busy !== null} disabled={isBusy} /> : null
  ) : mayOpen ? (
    <Button label="Open shift" icon="lock-open-outline" onPress={() => void open()} loading={opening.busy !== null} disabled={isBusy} />
  ) : null;

  return (
    <PermissionGate permission="shop:write">
      <Screen
        // The window can take the keyboard with it.
        resetKey={counting !== null}
        footer={
          button || hasNotes || now.isReadOnly ? (
            <>
              {counting ? null : <StepNotes step={closing} />}
              <StepNotes step={opening} />
              {now.isReadOnly ? <Muted>{READ_ONLY_MESSAGE}</Muted> : null}
              {button}
            </>
          ) : null
        }
      >
        <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={pulled} onRefresh={() => void pull()} />}>
          <NotUpToDate query={shifts} />
          {!shifts.data ? (
            !shopId ? <EmptyState icon="storefront-outline" message="There is no shop you can open a shift in." />
            : shifts.isError ? <ErrorState message={tillRefusal(shifts.error, 'Could not load the shift.')} onRetry={() => void shifts.refetch()} />
            : <DetailSkeleton />
          ) : shift ? (
            <Section title={name}>
              <Statuses statuses={[documentStatus('pos-shift', shift.status)]} />
              <DetailField label="Opened" value={[timeOn(companyToday(), shift.openedAt), shift.openedByName].filter(Boolean).join(' by ')} />
              <DetailField label="Cash at the start" value={formatMoney(Number(shift.openingCash))} />
              <DetailField label="Sales" value={shift.salesCount} />
              {Object.entries(shift.paymentTotals ?? {}).map(([method, amount]) => <DetailField key={method} label={`Taken by ${methodLabel(method)}`} value={formatMoney(Number(amount))} />)}
              {Number(shift.cashRefunds ?? 0) > 0 ? <DetailField label="Handed back in cash" value={formatMoney(Number(shift.cashRefunds))} /> : null}
              <DetailField label="Cash expected in the drawer" value={formatMoney(Number(shift.expectedCash))} />
            </Section>
          ) : (
            <>
              <Section title={name}>
                <Words tone="strong">No shift open</Words>
                <Words tone="muted">{till?.requiresShift ? 'This till sells only during a shift.' : 'A shift is optional on this till; it keeps the drawer’s cash in step.'}</Words>
                {mayOpen ? <MoneyField label="Cash in the drawer now" {...form.field('opening')} hint="Left empty, it starts with none." disabled={isBusy} /> : null}
              </Section>
              {now.sees('store-closing') ? <Button label="Close the day" icon="lock-closed-outline" variant="secondary" onPress={() => router.push({ pathname: '/store-closing', params: { shopId } } as unknown as Href)} disabled={isBusy} /> : null}
            </>
          )}
        </ScrollView>
      </Screen>
      {counting ? (
        <CashCountSheet
          title={`Close the shift on ${name}?`}
          expected={(shift?.id === counting.shift.id ? shift : counting.shift).expectedCash}
          confirmLabel="Close shift"
          step={closing}
          onCounted={(body) => count(counting.shift, counting.rules, body)}
          onClose={() => setCounting(null)}
        />
      ) : null}
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ page: { gap: spacing.md, paddingBottom: spacing.xl } });
