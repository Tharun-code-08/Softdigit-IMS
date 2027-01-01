import { useState } from 'react';
import { Alert, RefreshControl, ScrollView, StyleSheet, Text } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { DetailField } from '@/components/DetailField';
import { showToast } from '@/components/Toast';
import { Button, Card, EmptyState, Input, KeyboardAvoider, Muted, Screen, Subtitle } from '@/components/ui';
import { posKeys, refreshTillPreview, useShifts, useTills } from '@/hooks/use-pos';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { READ_ONLY_MESSAGE } from '@/lib/auth/access-state';
import { formatMoney } from '@/lib/format';
import { isOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { cashDifference } from '@/lib/pos/cash-count';
import { tillRefusal, methodLabel } from '@/lib/pos/till';
import { useAuthStore } from '@/store/authStore';
import { colors, typography } from '@/theme';

/**
 * A till's shift (mobile 3.1): open it with the cash in the drawer, see its running takings and the cash expected,
 * and close it with a count (a reason when the count differs). The expected cash is shown first (owner's choice).
 */
export default function ShiftScreen() {
  const user = useAuthStore((s) => s.user);
  const readOnly = useReadOnlyPlan();
  const params = useLocalSearchParams<{ shopId?: string; tillId?: string }>();
  const shopId = params.shopId ?? '';
  const tillId = params.tillId || null;
  const queryClient = useQueryClient();
  const till = (useTills(shopId).data ?? []).find((t) => t.id === tillId) ?? null;
  const shifts = useShifts(shopId, 'OPEN');
  const shift = (shifts.data ?? []).find((s) => (s.posProfileId ?? null) === tillId) ?? null;
  const [opening, setOpening] = useState('');
  const [counted, setCounted] = useState('');
  const [reason, setReason] = useState('');
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: posKeys.all });
    // The till stays open underneath: whether it needs a shift is asked again.
    void refreshTillPreview(queryClient);
  };

  const open = useMutation({
    mutationFn: async () => (await api.post('/pos/shifts', { shopId, ...(tillId ? { posProfileId: tillId } : {}), openingCash: Number(opening || 0) })).data,
    onSuccess: () => {
      showToast('Shift opened');
      setOpening('');
      refresh();
    },
    onError: (error) => Alert.alert('Shift not opened', tillRefusal(error, 'The server refused to open the shift.')),
  });
  const close = useMutation({
    mutationFn: async () => (await api.post(`/pos/shifts/${shift!.id}/close`, { actualCash: Number(counted), ...(reason.trim() ? { varianceReason: reason.trim() } : {}) })).data,
    onSuccess: () => {
      showToast('Shift closed');
      setCounted('');
      setReason('');
      refresh();
    },
    onError: (error) => Alert.alert('Shift not closed', tillRefusal(error, 'The server refused to close the shift.')),
  });

  if (!hasPermission(user, 'shop:write')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t open or close till shifts." />
      </Screen>
    );
  }

  const difference = shift ? cashDifference(shift.expectedCash, counted) : null;
  const needsReason = difference !== null && difference !== 0;

  function confirmClose() {
    if (!shift || difference === null) return;
    if (!isOnline()) return void Alert.alert('You’re offline', 'Shifts are closed only while connected.');
    Alert.alert('Close the shift?', `Counted ${formatMoney(Number(counted))}${difference ? ` (${difference > 0 ? 'over' : 'short'} by ${formatMoney(Math.abs(difference))})` : ''}.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Close shift', onPress: () => close.mutate() },
    ]);
  }

  return (
    <Screen>
      <KeyboardAvoider>
        <ScrollView keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={shifts.isRefetching} onRefresh={() => void shifts.refetch()} />}>
          <Text style={styles.title}>{till?.name ?? 'Shop counter'}</Text>
          {shifts.isError ? (
            <Muted style={styles.problem}>{tillRefusal(shifts.error, 'Could not load the shift.')}</Muted>
          ) : shift ? (
            <>
              <Subtitle>Open shift</Subtitle>
              <Card>
                <DetailField label="Opened" value={`${new Date(shift.openedAt).toLocaleTimeString()}${shift.openedByName ? ` by ${shift.openedByName}` : ''}`} />
                <DetailField label="Cash at the start" value={formatMoney(Number(shift.openingCash))} />
                <DetailField label="Sales" value={String(shift.salesCount)} />
                {Object.entries(shift.paymentTotals ?? {}).map(([method, amount]) => (
                  <DetailField key={method} label={`Taken by ${methodLabel(method)}`} value={formatMoney(Number(amount))} />
                ))}
                {Number(shift.cashRefunds ?? 0) > 0 ? <DetailField label="Handed back in cash" value={formatMoney(Number(shift.cashRefunds))} /> : null}
                <DetailField label="Cash expected in the drawer" value={formatMoney(Number(shift.expectedCash))} />
              </Card>
              {readOnly ? (
                <Muted>{READ_ONLY_MESSAGE}</Muted>
              ) : (
                <>
                  <Subtitle>Close the shift</Subtitle>
                  <Input label="Cash counted in the drawer" keyboardType="decimal-pad" value={counted} onChangeText={setCounted} />
                  {difference !== null ? (
                    <Muted style={difference ? styles.problem : undefined}>{difference === 0 ? 'Matches the expected cash.' : `${difference > 0 ? 'Over' : 'Short'} by ${formatMoney(Math.abs(difference))}.`}</Muted>
                  ) : null}
                  {needsReason ? <Input label="Why it differs" value={reason} onChangeText={setReason} placeholder="e.g. Change given wrongly" maxLength={300} /> : null}
                  <Button label="Close shift" onPress={confirmClose} loading={close.isPending} disabled={difference === null || (needsReason && !reason.trim()) || close.isPending} />
                </>
              )}
            </>
          ) : (
            <>
              <Subtitle>No shift open</Subtitle>
              <Muted>{till?.requiresShift ? 'This till sells only during a shift.' : 'A shift is optional on this till; it keeps the drawer’s cash in step.'}</Muted>
              {readOnly ? (
                <Muted>{READ_ONLY_MESSAGE}</Muted>
              ) : (
                <>
                  <Input label="Cash in the drawer now" keyboardType="decimal-pad" value={opening} onChangeText={setOpening} placeholder="0" />
                  <Button label="Open shift" onPress={() => (isOnline() ? open.mutate() : Alert.alert('You’re offline', 'Shifts are opened only while connected.'))} loading={open.isPending} disabled={open.isPending || (opening.trim() !== '' && !(Number(opening) >= 0))} />
                </>
              )}
            </>
          )}
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: typography.size.lg, fontWeight: typography.weight.semibold as '600', color: colors.text },
  problem: { color: colors.danger },
});
