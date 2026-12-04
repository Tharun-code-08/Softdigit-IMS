import { useEffect, useMemo, useState } from 'react';
import { Alert, RefreshControl, ScrollView, StyleSheet, Text } from 'react-native';
import { DetailField } from '@/components/DetailField';
import { ShopChips } from '@/components/ShopChips';
import { StatusBadge } from '@/components/StatusBadge';
import { showToast } from '@/components/Toast';
import { Button, Card, EmptyState, Input, KeyboardAvoider, ListRow, Muted, Screen, Subtitle } from '@/components/ui';
import { useShops } from '@/hooks/use-shops';
import { useClosingAction, useClosings, useDaySummary, type Closing } from '@/hooks/use-store-closing';
import { formatDate, formatMoney } from '@/lib/format';
import { localDateString } from '@/lib/local-date';
import { isOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { cashDifference } from '@/lib/pos/cash-count';
import { CLOSING_STATUS_TEXT, closingActions } from '@/lib/pos/closing-rules';
import { tillRefusal, methodLabel } from '@/lib/pos/till';
import { defaultShopId, isShopOnlyUser } from '@/lib/shop-scope';
import { useAuthStore } from '@/store/authStore';
import { colors, typography } from '@/theme';

const n = (v: string | number | null | undefined) => Number(v ?? 0);

/**
 * Inventory › Sales › Store closing (mobile 3.1, S2): start the day, see its till shifts and takings, count the cash
 * against the expected figure (shown first, owner's choice) and submit; an owner or admin approves or sends it back,
 * then completes it, which posts the cash short or over. Approve and complete ask for a fingerprint, face or PIN.
 */
export default function StoreClosingScreen() {
  const user = useAuthStore((s) => s.user);
  const shopsQuery = useShops();
  const shops = useMemo(() => (shopsQuery.data ?? []).filter((s) => s.isActive), [shopsQuery.data]);
  const [shopId, setShopId] = useState(defaultShopId(user));
  useEffect(() => {
    if (!shopId && shops.length) setShopId(shops[0].id);
  }, [shopId, shops]);
  const today = localDateString();
  const closings = useClosings(shopId);
  const summary = useDaySummary(shopId, today, hasPermission(user, 'report:view'));
  const act = useClosingAction();
  const [opening, setOpening] = useState('');
  const [counted, setCounted] = useState('');
  const [reason, setReason] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const canWrite = hasPermission(user, 'shop:write');

  const all = closings.data ?? [];
  const todays = all.find((c) => c.closingDate.slice(0, 10) === today) ?? null;
  // The day to work on: today's, else the latest one still in progress.
  const current = todays ?? all.find((c) => c.status !== 'COMPLETED') ?? null;
  const past = all.filter((c) => c !== current).slice(0, 14);

  async function run(action: Parameters<typeof act.mutateAsync>[0], done: string) {
    if (!isOnline()) return void Alert.alert('You’re offline', 'Store closing works only while connected.');
    try {
      await act.mutateAsync(action);
      showToast(done);
      setCounted('');
      setReason('');
      setRejectReason('');
    } catch (error) {
      Alert.alert('Not done', tillRefusal(error, 'The server refused it.'));
    }
  }

  if (!hasPermission(user, 'shop:read')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t see store closing." />
      </Screen>
    );
  }

  return (
    <Screen>
      <KeyboardAvoider>
        <ScrollView keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={closings.isRefetching} onRefresh={() => void closings.refetch()} />}>
          {shops.length > 1 ? <ShopChips shops={shops} value={shopId} onChange={setShopId} disabled={isShopOnlyUser(user)} /> : null}

          {summary.data ? (
            <>
              <Subtitle>Today’s sales</Subtitle>
              <Card>
                <DetailField label="Sales" value={`${summary.data.sales.invoices} · ${formatMoney(n(summary.data.sales.total))}`} />
                {summary.data.sales.creditNotes ? <DetailField label="Credit given" value={formatMoney(n(summary.data.sales.credited))} /> : null}
                <DetailField label="Net" value={formatMoney(n(summary.data.sales.net))} />
                {Object.entries(summary.data.takings?.byMethod ?? {}).map(([method, amount]) => (
                  <DetailField key={method} label={`Taken by ${methodLabel(method)}`} value={formatMoney(amount)} />
                ))}
              </Card>
            </>
          ) : null}

          {closings.isError ? (
            <Muted style={styles.problem}>{tillRefusal(closings.error, 'Could not load store closing.')}</Muted>
          ) : current ? (
            <CurrentDay
              closing={current}
              me={{ id: user?.id ?? '', role: user?.role, canWrite }}
              counted={counted}
              setCounted={setCounted}
              reason={reason}
              setReason={setReason}
              rejectReason={rejectReason}
              setRejectReason={setRejectReason}
              busy={act.isPending}
              run={run}
            />
          ) : canWrite ? (
            <>
              <Subtitle>Today</Subtitle>
              <Muted>Start today’s closing to count the drawer at the end of the day.</Muted>
              <Input label="Cash in the drawer at opening" keyboardType="decimal-pad" value={opening} onChangeText={setOpening} placeholder="Last counted cash" />
              <Button label="Start today’s closing" loading={act.isPending} onPress={() => run({ kind: 'start', shopId, ...(opening.trim() ? { openingCash: Number(opening) } : {}) }, 'Today’s closing started')} />
            </>
          ) : (
            <Muted>No store day has been started today.</Muted>
          )}

          {past.length ? <Subtitle>Earlier days</Subtitle> : null}
          {past.map((c) => (
            <ListRow key={c.id} title={formatDate(c.closingDate)} subtitle={c.actualCash != null ? `Counted ${formatMoney(n(c.actualCash))} · ${n(c.variance) === 0 ? 'matched' : `${n(c.variance) > 0 ? 'over' : 'short'} ${formatMoney(Math.abs(n(c.variance)))}`}` : CLOSING_STATUS_TEXT[c.status]} right={<StatusBadge status={c.status} />} />
          ))}
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

function CurrentDay({
  closing,
  me,
  counted,
  setCounted,
  reason,
  setReason,
  rejectReason,
  setRejectReason,
  busy,
  run,
}: {
  closing: Closing;
  me: { id: string; role: string | null | undefined; canWrite: boolean };
  counted: string;
  setCounted: (v: string) => void;
  reason: string;
  setReason: (v: string) => void;
  rejectReason: string;
  setRejectReason: (v: string) => void;
  busy: boolean;
  run: (action: Parameters<ReturnType<typeof useClosingAction>['mutateAsync']>[0], done: string) => Promise<void>;
}) {
  const can = closingActions(closing, me);
  // Without customer_payment:read the money is left out: a blind count, with an optional reason the server asks
  // for only when the count does not match.
  const blind = closing.expectedCash === undefined;
  const difference = blind ? null : cashDifference(closing.expectedCash ?? 0, counted);
  const countValid = cashDifference(0, counted) !== null;
  const needsReason = difference !== null && difference !== 0;

  return (
    <>
      <Subtitle>{formatDate(closing.closingDate)}</Subtitle>
      <Card>
        <StatusBadge status={closing.status} />
        <Muted>{CLOSING_STATUS_TEXT[closing.status]}</Muted>
        {closing.status === 'REJECTED' && closing.rejectionReason ? <Muted style={styles.problem}>{`Sent back: ${closing.rejectionReason}`}</Muted> : null}
        {blind ? null : <DetailField label="Cash at opening" value={formatMoney(n(closing.openingCash))} />}
        {Object.entries(closing.paymentTotals ?? {}).map(([method, amount]) => (
          <DetailField key={method} label={`Taken by ${methodLabel(method)}`} value={formatMoney(amount)} />
        ))}
        {blind ? null : <DetailField label="Cash expected in the drawer" value={formatMoney(n(closing.expectedCash))} />}
        {closing.actualCash != null ? <DetailField label="Counted" value={formatMoney(n(closing.actualCash))} /> : null}
        {closing.actualCash != null && n(closing.variance) !== 0 ? <DetailField label={n(closing.variance) > 0 ? 'Over' : 'Short'} value={formatMoney(Math.abs(n(closing.variance)))} /> : null}
        {closing.varianceReason ? <Muted>{`Reason: ${closing.varianceReason}`}</Muted> : null}
      </Card>

      {closing.shifts.length ? <Subtitle>Till shifts</Subtitle> : null}
      {closing.shifts.map((s) => (
        <ListRow
          key={s.id}
          title={s.posProfile?.name ?? 'Shop counter'}
          subtitle={s.status === 'OPEN' ? 'Still open: close it from the till' : s.actualCash === undefined ? 'Closed' : `Counted ${formatMoney(n(s.actualCash))}${n(s.variance) ? ` · ${n(s.variance) > 0 ? 'over' : 'short'} ${formatMoney(Math.abs(n(s.variance)))}` : ''}`}
          right={<StatusBadge status={s.status} />}
        />
      ))}

      {can.submit ? (
        can.openShifts ? (
          <Muted style={styles.problem}>{`Close the open till shift${can.openShifts === 1 ? '' : 's'} first.`}</Muted>
        ) : (
          <>
            <Subtitle>Count the cash</Subtitle>
            <Input label="Cash counted in the drawer" keyboardType="decimal-pad" value={counted} onChangeText={setCounted} />
            {difference !== null ? <Muted style={difference ? styles.problem : undefined}>{difference === 0 ? 'Matches the expected cash.' : `${difference > 0 ? 'Over' : 'Short'} by ${formatMoney(Math.abs(difference))}.`}</Muted> : null}
            {needsReason ? <Input label="Why it differs" value={reason} onChangeText={setReason} maxLength={300} /> : null}
            {blind ? <Input label="Reason, if the cash is over or short" value={reason} onChangeText={setReason} maxLength={300} /> : null}
            <Button
              label="Submit for approval"
              loading={busy}
              disabled={(blind ? !countValid : difference === null) || (needsReason && !reason.trim()) || busy}
              onPress={() => run({ kind: 'submit', id: closing.id, actualCash: Number(counted), ...(needsReason || (blind && reason.trim()) ? { varianceReason: reason.trim() } : {}) }, 'Submitted for approval')}
            />
          </>
        )
      ) : null}

      {can.decide ? (
        <>
          <Subtitle>Approve</Subtitle>
          <Button label="Approve" icon="checkmark" loading={busy} onPress={() => run({ kind: 'approve', id: closing.id }, 'Closing approved')} />
          <Input label="Reason to send it back" value={rejectReason} onChangeText={setRejectReason} maxLength={300} />
          <Button label="Send back" variant="danger" disabled={!rejectReason.trim() || busy} onPress={() => run({ kind: 'reject', id: closing.id, reason: rejectReason.trim() }, 'Sent back to count again')} />
        </>
      ) : closing.status === 'PENDING_APPROVAL' && closing.submittedById === me.id ? (
        <Muted>You submitted this count, so someone else approves it.</Muted>
      ) : null}

      {can.complete ? (
        <Button
          label="Complete the day"
          icon="lock-closed-outline"
          loading={busy}
          onPress={() =>
            Alert.alert('Complete the day?', n(closing.variance) ? `The cash ${n(closing.variance) > 0 ? 'over' : 'short'} of ${formatMoney(Math.abs(n(closing.variance)))} is posted to the books.` : 'The day is closed.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Complete', onPress: () => void run({ kind: 'complete', id: closing.id }, 'Day completed') },
            ])
          }
        />
      ) : null}
      <Text style={styles.spacer} />
    </>
  );
}

const styles = StyleSheet.create({
  problem: { color: colors.danger },
  spacer: { height: 24, fontSize: typography.size.base },
});
