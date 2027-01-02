import { useEffect, useState } from 'react';
import { RefreshControl, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { DetailField } from '@/components/DetailField';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { FilterChips } from '@/components/FilterChips';
import { TextField } from '@/components/kit/Fields';
import { OpenCard } from '@/components/kit/OpenCard';
import { Item, NotUpToDate, Section, Statuses, Words } from '@/components/kit/Parts';
import { StepNotes } from '@/components/kit/StepNotes';
import { StepSheet } from '@/components/kit/StepSheet';
import { PermissionGate } from '@/components/PermissionGate';
import { CashCountSheet } from '@/components/pos/CashCountSheet';
import { SectionHeader } from '@/components/SectionHeader';
import { showToast } from '@/components/Toast';
import { Button, EmptyState, Muted, Screen } from '@/components/ui';
import { useActionContext, useActions } from '@/hooks/use-actions';
import { askToLeave, useLeaveGuard } from '@/hooks/use-leave-guard';
import { useListAddress } from '@/hooks/use-list-address';
import { usePulled } from '@/hooks/use-pulled';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useStep } from '@/hooks/use-step';
import { approveDay, completeDay, rereadDays, sendDayBack, startDay, submitDay, useClosings, useDaySummary, useRefreshClosing, type Closing, type DaySummary } from '@/hooks/use-store-closing';
import { useTyped } from '@/hooks/use-typed';
import { formatMoney } from '@/lib/format';
import type { OfferedAction } from '@/lib/kit/actions';
import { START_DAY, startedAs, STARTED_BY_ANOTHER, STORE_DAY_ACTIONS, submittedAs, type ShopToday, type StoreDayAction } from '@/lib/kit/actions/store-day';
import { ID } from '@/lib/kit/address';
import { companyToday } from '@/lib/kit/clock';
import { formatDate } from '@/lib/kit/dates';
import { documentStatus } from '@/lib/kit/document-status';
import { leaveQuestion } from '@/lib/kit/leave-rules';
import { typedAmount } from '@/lib/kit/money-field';
import { READ_ONLY_MESSAGE } from '@/lib/plan-wording';
import { cashOf, openingProblems, overOrShort } from '@/lib/pos/cash-count';
import { CLOSING_STATUS_TEXT, closingHint, countedText, dayOf, dayToShow, isOver, openingHint, sentBackFor, startedToday } from '@/lib/pos/closing-rules';
import { methodLabel, tillRefusal, tillShop } from '@/lib/pos/till';
import { spacing } from '@/theme';

/** How many of the other days stand below. */
const OTHER_DAYS = 14;
const amountText = (value: string | number | null | undefined) => formatMoney(Number(value ?? 0));
/** The cash at opening of today, as it is typed. */
const useOpening = () => useTyped(() => ({ opening: '' }));

/**
 * Accounting › Money in › Store closing: start the day, see what was taken and its till shifts, count the cash and send it in. An owner or admin approves it or sends
 * it back, and completing it posts what the cash was over or short. `shopId` and `day` stand in the address: the till leads here with its shop.
 */
export default function StoreClosingScreen() {
  const scope = useShopScope();
  const { asked, change } = useListAddress({ shopId: ID, day: ID }, ['shopId', 'day']);
  const shopId = tillShop(asked.shopId ?? '', scope.shops, scope.shopId);
  const today = companyToday();
  const query = useClosings(shopId);
  /** Here and not in the part that is drawn anew for another day, so that looking at one loses nothing. */
  const opening = useOpening();
  const { restart } = opening;
  // It is the cash of one shop on one day.
  useEffect(() => restart({ opening: '' }), [restart, shopId, today]);
  /** The day that somebody is at work on. It stays, also when a colleague starts today meanwhile. */
  const [held, setHeld] = useState<string | null>(null);
  const day = dayToShow(query.data ?? [], { asked: held ?? asked.day, today });
  /** A link can ask for a day that is not among those that the server lists, and then another one is shown. */
  const isMissing = asked.day !== undefined && query.data !== undefined && !query.data.some(({ id }) => id === asked.day);
  function go(to: Parameters<typeof change>[0]) {
    setHeld(null);
    change(to);
  }

  return (
    <PermissionGate permission="shop:read">
      {/* Another day, or another shop, begins anew: what was refused or is not known yet belongs to the one before. */}
      <StoreDays key={`${shopId}:${day?.id ?? ''}`} shopId={shopId} today={today} query={query} day={day} isMissing={isMissing} opening={opening} onShop={(id) => go({ shopId: id, day: '' })} onDay={(id) => go({ day: id })} onHold={setHeld} />
    </PermissionGate>
  );
}

function StoreDays({ shopId, today, query, day, isMissing, opening, onShop, onDay, onHold }: {
  shopId: string;
  today: string;
  query: ReturnType<typeof useClosings>;
  /** The one that is shown. Null: none was started today, and every earlier one is done with. */
  day: Closing | null;
  /** The one that was asked for is not in the list. */
  isMissing: boolean;
  opening: ReturnType<typeof useOpening>;
  onShop: (shopId: string) => void;
  onDay: (id: string) => void;
  /** The day that has to stay as long as a window is open, a step is not over, or there is something to read about one. Or null. */
  onHold: (id: string | null) => void;
}) {
  const insets = useSafeAreaInsets();
  const { shops } = useShopScope();
  const now = useActionContext();
  const queryClient = useQueryClient();
  const refresh = useRefreshClosing();
  const date = day ? dayOf(day) : today;
  const seesSales = now.can('report:view');
  const summary = useDaySummary(shopId, date, seesSales);
  const { pulled, pull } = usePulled(() => Promise.all([query.refetch(), seesSales ? summary.refetch() : null]));

  const step = useStep<Closing>({ record: day, reread: async () => (await rereadDays(queryClient, shopId))?.find(({ id }) => id === day?.id) ?? null, onChanged: refresh });
  const { main, rest } = useActions(STORE_DAY_ACTIONS, day);
  /** The window that is open. */
  const [asking, setAsking] = useState<OfferedAction<Closing, StoreDayAction> | null>(null);

  async function onAction(action: OfferedAction<Closing, StoreDayAction>, one: Closing) {
    const { id, step: rules } = action;
    if (!rules) return;
    step.clear();
    if (id === 'submit' || id === 'send-back') return setAsking(action);
    await step.take(one, { id, rules, send: (headers) => (id === 'approve' ? approveDay : completeDay)(one.id, headers) });
  }

  const days = query.data;
  const isBusy = step.busy !== null;
  const hint = day === null || isOver(day) ? null : now.isReadOnly ? READ_ONLY_MESSAGE : closingHint(day, { id: now.me.id, mayWrite: now.can('shop:write') });
  const hasNotes = step.refusal !== null || step.other !== null || step.unknown !== null;
  const hasFoot = day !== null && (main !== null || rest.length > 0 || hint !== null || hasNotes);
  const heldId = day && (asking !== null || isBusy || hasNotes) ? day.id : null;
  useEffect(() => onHold(heldId), [onHold, heldId]);

  const mayStart = days !== undefined && startedToday(days, today) === null && now.can('shop:write') && !now.isReadOnly;
  const rules = asking?.step;
  const others = (days ?? []).filter(({ id }) => id !== day?.id).slice(0, OTHER_DAYS);

  return (
    <Screen
      // The window can take the keyboard with it.
      resetKey={asking !== null}
      footer={
        day && hasFoot ? (
          <>
            {asking ? null : <StepNotes step={step} />}
            {hint ? <Muted>{hint}</Muted> : null}
            {main ? <Button label={main.label} icon={main.icon} onPress={() => void onAction(main, day)} loading={step.busy === main.id} disabled={isBusy} /> : null}
            {rest.map((action) => <Button key={action.id} label={action.label} icon={action.icon} variant="secondary" size="sm" onPress={() => void onAction(action, day)} loading={step.busy === action.id} disabled={isBusy} />)}
          </>
        ) : null
      }
    >
      {shops.length > 1 ? <FilterChips options={shops.map(({ id, shopName }) => ({ value: id, label: shopName }))} value={shopId} onChange={(id) => (isBusy ? undefined : onShop(id))} keepsChosenInView /> : null}
      <ScrollView contentContainerStyle={{ gap: spacing.md, paddingBottom: (hasFoot ? 0 : insets.bottom) + spacing.xl }} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={pulled} onRefresh={() => void pull()} />}>
        <NotUpToDate query={query} />
        {!days ? (
          !shopId ? <EmptyState icon="storefront-outline" message="There is no shop you can close the day for." />
          : query.isError ? <ErrorState message={tillRefusal(query.error, 'Could not load store closing.')} onRetry={() => void query.refetch()} />
          : <DetailSkeleton />
        ) : (
          <>
            {isMissing ? <Section warning><Words>The store day you opened is not in this list. It may be too long ago, or of a shop that is closed.</Words></Section> : null}
            {day ? <DayFacts day={day} /> : null}
            {mayStart ? <StartToday shopId={shopId} today={today} days={days} form={opening} onStarted={refresh} /> : day ? null : <Section><Words>No store day has been started today.</Words></Section>}
            {summary.data ? <Sales title={date === today ? 'All bills of today' : `All bills of ${formatDate(date)}`} {...summary.data} /> : null}
            {others.length > 0 ? <SectionHeader title="Other days" /> : null}
            {others.map((other) => (
              <OpenCard
                key={other.id}
                title={formatDate(dayOf(other))}
                about={countedText(other, CLOSING_STATUS_TEXT[other.status])}
                statuses={[documentStatus('store-day', other.status)]}
                hint="Shows this day"
                onPress={() => (isBusy ? undefined : onDay(other.id))}
              />
            ))}
          </>
        )}
      </ScrollView>

      {asking?.id === 'submit' && rules && day ? (
        <CashCountSheet
          title={`Submit ${formatDate(date)} for approval?`}
          expected={day.expectedCash}
          paidOut={day.cashExpenses}
          confirmLabel={asking.label}
          step={step}
          onCounted={(count) => step.take(day, { id: 'submit', rules: { ...rules, stands: submittedAs(count.actualCash, now.me.id) }, send: (headers) => submitDay(day.id, count, headers) })}
          onClose={() => setAsking(null)}
        />
      ) : null}
      {asking?.id === 'send-back' && rules && day ? (
        <StepSheet
          title={`Send ${formatDate(date)} back?`}
          text="The cash is counted again, and the day is submitted once more."
          reason={{ hint: 'Whoever counts again reads it.' }}
          confirmLabel={asking.label}
          step={step}
          onConfirm={(reason) => step.take(day, { id: 'send-back', rules, send: (headers) => sendDayBack(day.id, reason, headers) })}
          onClose={() => setAsking(null)}
        />
      ) : null}
    </Screen>
  );
}

/** The cash of a day as the server has it, and its till shifts. */
function DayFacts({ day }: { day: Closing }) {
  const { status, openingCash, paymentTotals, cashRefunds, cashExpenses, expectedCash, actualCash, variance, varianceReason, shifts } = day;
  const sentBack = sentBackFor(day);
  const difference = overOrShort(Number(variance));
  return (
    <>
      <Section title={formatDate(dayOf(day))} warning={sentBack !== null}>
        <Statuses statuses={[documentStatus('store-day', status)]} />
        <Words tone="muted">{CLOSING_STATUS_TEXT[status]}</Words>
        {sentBack ? <Words>{`Sent back: ${sentBack}`}</Words> : null}
        <DetailField label="Cash at opening" value={amountText(openingCash)} />
        {Object.entries(paymentTotals ?? {}).map(([method, amount]) => <DetailField key={method} label={`Taken by ${methodLabel(method)}`} value={amountText(amount)} />)}
        {Number(cashRefunds ?? 0) > 0 ? <DetailField label="Handed back in cash" value={amountText(cashRefunds)} /> : null}
        {Number(cashExpenses ?? 0) > 0 ? <DetailField label="Cash expenses and suppliers paid in cash" value={amountText(cashExpenses)} /> : null}
        <DetailField label="Cash expected in the drawer" value={amountText(expectedCash)} />
        {actualCash !== null ? <DetailField label="Counted" value={amountText(actualCash)} /> : null}
        {actualCash !== null && difference ? <DetailField label={Number(variance) > 0 ? 'Over' : 'Short'} value={formatMoney(Math.abs(Number(variance)))} /> : null}
        {varianceReason ? <Words tone="muted">{`Reason: ${varianceReason}`}</Words> : null}
      </Section>
      {shifts.length > 0 ? (
        <Section title="Till shifts">
          {shifts.map((shift, index) => (
            <Item key={shift.id} first={index === 0}>
              <Words tone="strong">{shift.posProfile?.name ?? 'Shop counter'}</Words>
              <Statuses statuses={[documentStatus('pos-shift', shift.status)]} />
              <Words tone="muted">{[countedText(shift, 'Still open: close it from the till'), shift.varianceReason].filter(Boolean).join(' · ')}</Words>
            </Item>
          ))}
        </Section>
      ) : null}
    </>
  );
}

/**
 * The bills of the shop on that day and the money taken, for whoever sees reports. They are more than the sales of the till, which has a list of its own
 * by that name: also what was billed in Accounting.
 */
function Sales({ title, sales, takings, handedBack }: { title: string } & Pick<DaySummary, 'sales' | 'takings' | 'handedBack'>) {
  return (
    <Section title={title}>
      <Words tone="muted">From the till and from Accounting.</Words>
      <DetailField label={`Bills (${sales.invoices})`} value={amountText(sales.total)} />
      {sales.creditNotes ? <DetailField label="Credit given" value={amountText(sales.credited)} /> : null}
      <DetailField label="Net sales" value={amountText(sales.net)} />
      {Object.entries(takings.byMethod).map(([method, amount]) => <DetailField key={method} label={`Taken by ${methodLabel(method)}`} value={amountText(amount)} />)}
      {Object.entries(handedBack?.byMethod ?? {}).map(([method, amount]) => <DetailField key={method} label={`Handed back by ${methodLabel(method)}`} value={amountText(amount)} />)}
    </Section>
  );
}

/** Starts the store day of today. It goes once the day is there. */
function StartToday({ shopId, today, days, form, onStarted }: { shopId: string; today: string; days: readonly Closing[]; form: ReturnType<typeof useOpening>; onStarted: () => void }) {
  const queryClient = useQueryClient();
  const withDay = (day: ShopToday['day']): ShopToday => ({ id: shopId, day });
  const step = useStep<ShopToday>({ record: withDay(null), reread: async () => withDay(startedToday((await rereadDays(queryClient, shopId)) ?? [], today)), onChanged: onStarted });
  const isBusy = step.busy !== null;
  const question = leaveQuestion({ isTyped: form.isChanged, stage: isBusy ? 'sending' : 'open', keepsDraft: false, keepsSent: false });
  useLeaveGuard(question, () => askToLeave(question, () => undefined));

  async function start() {
    const problems = openingProblems(form.values);
    if (Object.keys(problems).length > 0) return form.mark(problems);
    const cash = form.values.opening.trim() ? cashOf(form.values.opening) : null;
    const isAsTyped = startedAs(cash);
    const { end } = await step.take(withDay(null), {
      id: 'start',
      rules: { ...START_DAY, stands: isAsTyped },
      send: () => startDay(shopId, cash),
      said: (day) => (isAsTyped(withDay(day)) === 'done' ? 'Today’s closing started' : STARTED_BY_ANOTHER),
    });
    if (end === 'done' || end === 'other') form.restart({ opening: '' });
    // The day stands in the place of this by now, so its words would not be seen here.
    if (end === 'other') showToast(STARTED_BY_ANOTHER, 'info', 5000);
  }

  return (
    <Section title="Today">
      <Words tone="muted">Start today’s closing to count the drawer at the end of the day.</Words>
      <TextField
        label="Cash in the drawer at opening"
        {...form.field('opening')}
        onChange={(text) => form.set({ opening: typedAmount(text) })}
        keyboardType="decimal-pad"
        hint={openingHint(days, today)}
        disabled={isBusy}
      />
      <StepNotes step={step} />
      <Button label="Start today’s closing" onPress={() => void start()} loading={isBusy} disabled={isBusy} />
    </Section>
  );
}
