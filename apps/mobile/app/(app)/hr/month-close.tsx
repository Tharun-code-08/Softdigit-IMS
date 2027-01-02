import { useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { useIsFocused } from 'expo-router';
import { ErrorState } from '@/components/ErrorState';
import { HrClosedPeople, HrOpenLines } from '@/components/hr/HrMonthLists';
import { HrClosePersonSheet, HrLockMonthSheet, HrPaidDaySheet, HrReopenMonthSheet } from '@/components/hr/HrMonthSheets';
import { HrButtons, HrLocked, HrNotUpToDate, HrSection, HrStatuses, HrText } from '@/components/hr/HrParts';
import { HrSettingCards } from '@/components/hr/HrSettingCards';
import { HrSheetText } from '@/components/hr/HrSheet';
import { HrShopFilter } from '@/components/hr/HrShopField';
import { SelectField } from '@/components/SelectField';
import { Button, EmptyState, Screen } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useHrMonths } from '@/hooks/use-hr-months';
import { useHrSettings } from '@/hooks/use-hr-setup';
import { usePageEnd } from '@/hooks/use-page-end';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { getApiErrorMessage } from '@/lib/api-error';
import { ID, MONTH } from '@/lib/hr/address';
import { formatMonth } from '@/lib/hr/dates';
import { MONTH_CHANGES } from '@/lib/hr/month-requests';
import { MONTH_STATUS, monthOptions, monthStep, monthToShow, MONTH_WORDS, standsText, type MonthStep } from '@/lib/hr/month-text';
import { OPEN_KINDS, type ClosingMonth } from '@/lib/hr/month-types';
import type { HrSettingKey } from '@/lib/hr/settings-text';
import { colors, spacing } from '@/theme';

/** What still has to be settled in a month, closing it, and what stands in a closed one. */
export default function HrMonthCloseScreen() {
  const { answersApprovals } = useHrRights();
  return (
    <Screen style={styles.screen}>
      {answersApprovals ? <MonthClose /> : <EmptyState icon="lock-closed-outline" message="Only the Owner and HR close a month." />}
    </Screen>
  );
}

/** The first month that is closed here. The company has the setting only when it closes its months. */
const FIRST_MONTH: readonly HrSettingKey[] = ['CLOSE_FROM'];

function MonthClose() {
  const end = usePageEnd();
  const settings = useHrSettings();
  const first = settings.data?.find(({ key }) => key === 'CLOSE_FROM');
  const isInFront = useIsFocused();
  const months = useHrMonths(isInFront && first !== undefined);

  if (!settings.data) return settings.isError ? <ErrorState message={getApiErrorMessage(settings.error, 'Could not load month close.')} onRetry={() => void settings.refetch()} /> : <Loading />;
  if (!first) return <EmptyState icon="lock-closed-outline" title="Month close is not switched on" message="Once it is switched on for your company, you settle the days of a month here and close it before pay." />;
  if (!months.data) return months.isError ? <ErrorState message={getApiErrorMessage(months.error, 'Could not load the months.')} onRetry={() => void months.refetch()} /> : <Loading />;
  if (months.data.length === 0) {
    return (
      <ScrollView contentContainerStyle={[styles.none, { paddingBottom: end }]}>
        <EmptyState icon="calendar-outline" title="No first month is set" message="Choose the first month that is closed here. The days before it stay as they are." />
        <HrSettingCards keys={FIRST_MONTH} />
      </ScrollView>
    );
  }
  return (
    <>
      <HrNotUpToDate query={months} />
      {/* As long as no month is closed, the first one can still be another one. */}
      <Months months={months.data} isInFront={isInFront} canChangeFirst={first.whoMayChange !== 'NOBODY'} />
    </>
  );
}

const Loading = () => <ActivityIndicator color={colors.primary} style={styles.loading} />;

const ADDRESS = { month: MONTH, kind: OPEN_KINDS, shop: ID } as const;
/** The window over the page. */
type Asking = { what: MonthStep; month: ClosingMonth } | { what: 'CLOSE_ONE' | 'REOPEN_ONE' };
const STEP_LABEL: Record<MonthStep, string> = { LOCK: MONTH_WORDS.LOCK.open, REOPEN: MONTH_WORDS.REOPEN.open, PAID_DAY: MONTH_WORDS.PAID_DAY.title };

function Months({ months, isInFront, canChangeFirst }: { months: readonly ClosingMonth[]; isInFront: boolean; canChangeFirst: boolean }) {
  const { asked, change } = useHrAddress(ADDRESS);
  const { kind, shop } = asked;
  const sender = useHrSender(MONTH_CHANGES);
  const readOnly = useReadOnlyPlan();
  const [asking, setAsking] = useState<Asking | null>(null);
  const month = monthToShow(months, asked.month) ?? months[0];
  const { step, whyNot } = monthStep(month);
  const isOpen = month.status === 'OPEN';

  /** The month stays in the address, or the next open one would take its place once the list is read again. */
  function ask(next: Asking) {
    change({ month: month.month });
    setAsking(next);
  }

  const head = (
    <View style={styles.head}>
      <HrText tone="muted">{MONTH_WORDS.about}</HrText>
      <SelectField label="Month" value={month.month} options={monthOptions(months)} onChange={(next) => change({ month: next, kind: '' })} />
      <HrSection title={formatMonth(month.month)}>
        <HrStatuses statuses={[MONTH_STATUS[month.status]]} />
        <HrText>{standsText(month)}</HrText>
        {whyNot ? <HrLocked>{whyNot}</HrLocked> : null}
        {readOnly ? <HrLocked>Your workspace is read-only, so no month can be closed or opened.</HrLocked> : null}
        {step && !readOnly ? <Button label={STEP_LABEL[step]} icon={step === 'LOCK' ? 'lock-closed-outline' : undefined} variant={step === 'LOCK' ? 'primary' : 'secondary'} size="sm" fullWidth={false} disabled={sender.busy} onPress={() => ask({ what: step, month })} /> : null}
      </HrSection>
      {!isOpen && month.notClosed ? <HrSheetText tone="warning">{`Somebody is missing here. ${month.notClosed}`}</HrSheetText> : null}
      {readOnly ? null : (
        <HrButtons>
          <Button label={MONTH_WORDS.CLOSE_ONE.open} icon="person-outline" variant="secondary" size="sm" fullWidth={false} disabled={sender.busy} onPress={() => ask({ what: 'CLOSE_ONE' })} />
          <Button label={MONTH_WORDS.REOPEN_ONE.open} variant="ghost" size="sm" fullWidth={false} disabled={sender.busy} onPress={() => ask({ what: 'REOPEN_ONE' })} />
        </HrButtons>
      )}
      <HrShopFilter area="attendance" value={shop ?? ''} onChange={(next) => change({ shop: next })} />
    </View>
  );
  const shared = { month: month.month, shopId: shop, isInFront, head };
  const close = () => setAsking(null);

  return (
    <>
      {isOpen
        ? <HrOpenLines key={month.month} {...shared} kind={kind} onKind={(next) => change({ kind: next })} foot={canChangeFirst ? <HrSettingCards keys={FIRST_MONTH} /> : null} />
        : <HrClosedPeople key={month.month} {...shared} mayChange={!readOnly} sender={sender} />}
      {asking?.what === 'LOCK' ? <HrLockMonthSheet month={asking.month.month} sender={sender} onClose={close} /> : null}
      {asking?.what === 'REOPEN' ? <HrReopenMonthSheet month={asking.month} sender={sender} onClose={close} /> : null}
      {asking?.what === 'PAID_DAY' ? <HrPaidDaySheet month={asking.month.month} sender={sender} onClose={close} /> : null}
      {asking?.what === 'CLOSE_ONE' || asking?.what === 'REOPEN_ONE' ? <HrClosePersonSheet reopens={asking.what === 'REOPEN_ONE'} sender={sender} onClose={close} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  none: { gap: spacing.md },
  head: { gap: spacing.md },
  loading: { paddingVertical: spacing.xl },
});
