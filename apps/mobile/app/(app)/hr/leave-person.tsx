import { useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HrBalanceLine, HrBalances } from '@/components/hr/HrBalances';
import { HrAddDaysSheet, HrOpeningSheet } from '@/components/hr/HrLeaveDaysSheets';
import { HrLeaveStarted, type LeaveStart } from '@/components/hr/HrLeaveSwitch';
import { HrLocked, HrNotUpToDate, HrSection, HrText } from '@/components/hr/HrParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { SelectField } from '@/components/SelectField';
import { StaleNotice } from '@/components/StaleNotice';
import { Button, EmptyState, Screen } from '@/components/ui';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrSender } from '@/hooks/use-hr-answers';
import { readAgain, useHrPersonLeave } from '@/hooks/use-hr-leave';
import { useHrLeaveTypes } from '@/hooks/use-hr-setup';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { getApiErrorMessage } from '@/lib/api-error';
import { ID } from '@/lib/hr/address';
import { companyToday } from '@/lib/hr/clock';
import { employeePath } from '@/lib/hr/hr-links';
import { mayAddDays, mayEnterOpening, typesToAdd } from '@/lib/hr/leave-balance';
import { LEAVE_CHANGES } from '@/lib/hr/leave-requests';
import { beforeStartText, yearText } from '@/lib/hr/leave-text';
import type { PersonLeave } from '@/lib/hr/leave-types';
import { openHrAddress } from '@/lib/hr/open-page';
import { colors, spacing } from '@/theme';

const ADDRESS = { person: ID, year: /^20\d\d$/ };

/** What one person has left, with every line of a leave year behind it: `person` is the employee, `year` the leave year. */
export default function HrLeavePersonScreen() {
  const { asked, change } = useHrAddress(ADDRESS);
  const { person, year } = asked;
  return (
    <HrLeaveStarted>
      {(start) => (person
        ? <OnePerson key={person} employeeId={person} year={year} start={start} onYear={(next) => change({ year: next })} />
        : <EmptyState icon="sunny-outline" message="This link does not name a person. Open it from the leave balances." />)}
    </HrLeaveStarted>
  );
}

/** One thing at a time is entered about a person. */
const THE_DAYS = 'days';

function OnePerson({ employeeId, year, start, onYear }: { employeeId: string; /** Left out: that of today. */ year?: string; start: LeaveStart; onYear: (year: string) => void }) {
  const query = useHrPersonLeave(employeeId, year);
  const types = useHrLeaveTypes();
  const sender = useHrSender(LEAVE_CHANGES);
  const readOnly = useReadOnlyPlan();
  const insets = useSafeAreaInsets();
  /** The window keeps the numbers it was opened with. */
  const [asking, setAsking] = useState<{ what: 'DAYS' | 'OPENING'; person: PersonLeave } | null>(null);

  const person = query.data;
  const all = types.data ?? [];
  const toAdd = person ? typesToAdd(person, all) : [];
  const mayAdd = !!person && !readOnly && mayAddDays(person, toAdd, { from: start.from, today: companyToday() });
  // The window has a field with the name of each type.
  const mayOpen = !!person && !readOnly && types.data !== undefined && mayEnterOpening(person);
  const close = () => setAsking(null);
  const shared = { start, sendAs: THE_DAYS, sender, onClose: close };

  return (
    <Screen
      style={styles.screen}
      // The windows have fields of their own.
      resetKey={asking !== null}
      footer={
        person && (mayAdd || mayOpen) ? (
          <View style={styles.footer}>
            {mayOpen ? <View style={styles.button}><Button label="Opening balance" variant="secondary" size="sm" disabled={sender.busy} onPress={() => setAsking({ what: 'OPENING', person })} /></View> : null}
            {mayAdd ? <View style={styles.button}><Button label="Add or take days" icon="create-outline" size="sm" disabled={sender.busy} onPress={() => setAsking({ what: 'DAYS', person })} /></View> : null}
          </View>
        ) : null
      }
    >
      <Stack.Screen options={{ title: person?.name ?? 'Leave' }} />
      {!person ? (
        query.isError ? <ErrorState message={getApiErrorMessage(query.error, 'Could not load what this person has left.')} onRetry={() => void query.refetch()} /> : <DetailSkeleton />
      ) : (
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: spacing.xl + (mayAdd || mayOpen ? 0 : insets.bottom) }]}
          refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} tintColor={colors.primary} />}
        >
          <HrNotUpToDate query={query} />
          {types.isError && !types.data ? <StaleNotice message="Could not load the list of leave types." onRetry={() => void types.refetch()} /> : null}
          {companyToday() < start.from ? <HrSheetText tone="info">{beforeStartText(start.from)}</HrSheetText> : null}
          {person.noJoiningDay ? <HrSheetText tone="warning">The joining day is missing. The waiting time counts as over.</HrSheetText> : null}
          <HrSection title="What is left">
            <HrText tone="muted">{[person.name, person.employeeCode, person.designation, person.shop?.name ?? 'No shop'].filter(Boolean).join(' · ')}</HrText>
            <HrBalances person={person} types={all} />
          </HrSection>
          {person.canChange ? null : <HrLocked>This is your own record. Only the Owner can change your balance.</HrLocked>}
          {person.canChange && readOnly ? <HrLocked>Your workspace is read-only, so these days cannot be changed.</HrLocked> : null}
          <HrSection title="Lines of the leave year">
            <SelectField label="Leave year" value={String(person.year.year)} onChange={onYear} options={person.years.map((one) => ({ value: String(one), label: yearText(one, start.yearStart) }))} />
            {person.lines.length === 0 ? <HrText tone="muted">Nothing in this leave year.</HrText> : null}
            {person.lines.map((line, index) => <HrBalanceLine key={line.id ?? `${line.kind} ${line.type.id} ${line.day}`} line={line} first={index === 0} />)}
          </HrSection>
          <Button label="Change history" icon="time-outline" variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`Change history of ${person.name}`} onPress={() => openHrAddress(employeePath(employeeId, 'history'))} />
        </ScrollView>
      )}
      {asking?.what === 'DAYS' ? <HrAddDaysSheet person={asking.person} types={typesToAdd(asking.person, all)} onSaved={(saved) => (saved === person?.year.year ? undefined : onYear(String(saved)))} {...shared} /> : null}
      {asking?.what === 'OPENING' ? <HrOpeningSheet person={asking.person} types={all} read={() => readAgain(query)} {...shared} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  content: { padding: spacing.base, gap: spacing.md },
  footer: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  button: { flexGrow: 1, flexBasis: 150 },
});
