import { useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DetailField } from '@/components/DetailField';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { FilterChips } from '@/components/FilterChips';
import { HrFold } from '@/components/hr/HrFold';
import { HrLeaveMonth } from '@/components/hr/HrLeaveMonth';
import { HrLeaveStarted } from '@/components/hr/HrLeaveSwitch';
import { HrLeaveTabs } from '@/components/hr/HrLeaveTabs';
import { HrRow } from '@/components/hr/HrLinks';
import { HrList } from '@/components/hr/HrList';
import { HrNotUpToDate, HrSection, HrText } from '@/components/hr/HrParts';
import { HrShopFilter } from '@/components/hr/HrShopField';
import { HrMonthField } from '@/components/hr/HrSteppers';
import { Button, EmptyState, Screen } from '@/components/ui';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrLeaveCalendar } from '@/hooks/use-hr-leave';
import { useWholeList } from '@/hooks/use-whole-list';
import { getApiErrorMessage } from '@/lib/api-error';
import { ID, MONTH } from '@/lib/hr/address';
import { companyToday } from '@/lib/hr/clock';
import { addMonths, formatDay } from '@/lib/hr/dates';
import { employeePath } from '@/lib/hr/hr-links';
import { awayPage } from '@/lib/hr/hr-pages';
import { calendarDays, dayLines, MARK_TEXT, personMonth } from '@/lib/hr/leave-calendar';
import { leavePath } from '@/lib/hr/leave-tabs';
import type { CalendarRow } from '@/lib/hr/leave-types';
import { openHrAddress } from '@/lib/hr/open-page';
import { colors, spacing } from '@/theme';

/** Who is on leave in one month, also in one that lies ahead: by day, or person by person. */
export default function HrLeaveCalendarScreen() {
  return (
    <Screen style={styles.screen}>
      <HrLeaveStarted tab="/hr/leave/calendar">{() => <Calendar />}</HrLeaveStarted>
    </Screen>
  );
}

const ADDRESS = { month: MONTH, shop: ID, view: ['people'] } as const;
/** Leave can be entered up to a year ahead. */
const MONTHS_AHEAD = 12;
const personId = ({ employeeId }: CalendarRow) => employeeId;
const NOBODY = { icon: 'people-outline', title: 'Nobody works here in this month', message: 'Choose another month or another shop.' } as const;

function Calendar() {
  const { asked, change } = useHrAddress(ADDRESS);
  const today = companyToday();
  const thisMonth = today.slice(0, 7);
  const { month = thisMonth, shop, view } = asked;
  const query = useHrLeaveCalendar({ month, shopId: shop });
  const people = useWholeList(query, query.data ?? [], personId);
  return (
    <>
      <HrLeaveTabs tab="/hr/leave/calendar" shop={shop} />
      <HrMonthField value={month} max={addMonths(thisMonth, MONTHS_AHEAD)} onChange={(next) => change({ month: next })} />
      <HrShopFilter area="attendance" value={shop ?? ''} onChange={(next) => change({ shop: next })} />
      <FilterChips value={view ?? ''} onChange={(next) => change({ view: next })} options={[{ value: '', label: 'By day' }, { value: 'people', label: 'By person' }]} />
      {view ? (
        <HrList list={people} about="the leave calendar" part={`${month} ${shop}`} empty={NOBODY} renderItem={(row) => <PersonMonth row={row} />} />
      ) : query.data === undefined ? (
        query.isError ? <ErrorState message={getApiErrorMessage(query.error, 'Could not load the leave calendar.')} onRetry={() => void query.refetch()} /> : <DetailSkeleton />
      ) : (
        <ByDay key={month} month={month} today={today} shop={shop} rows={query.data} query={query} />
      )}
    </>
  );
}

type Query = ReturnType<typeof useHrLeaveCalendar>;

/** The month with its numbers, and below it who is on leave on the chosen day. */
function ByDay({ month, today, shop, rows, query }: { month: string; today: string; shop?: string; rows: CalendarRow[]; query: Query }) {
  const insets = useSafeAreaInsets();
  const [chosen, setChosen] = useState(today.startsWith(month) ? today : `${month}-01`);
  const days = useMemo(() => calendarDays(rows, month), [rows, month]);
  const { leave, free } = useMemo(() => dayLines(rows, chosen), [rows, chosen]);
  return (
    <ScrollView
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}
      refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} tintColor={colors.primary} />}
    >
      <HrNotUpToDate query={query} />
      {rows.length === 0 ? <EmptyState {...NOBODY} /> : (
        <>
          <HrLeaveMonth month={month} days={days} today={today} chosen={chosen} onChoose={setChosen} />
          <HrSection title={formatDay(chosen)}>
            {leave.length === 0 ? <HrText tone="muted">Nobody is on leave on this day.</HrText> : null}
            {leave.map(({ row, mark }) => (
              <HrRow key={`${row.employeeId} ${mark.requestId}`} title={row.name} text={mark.text} status={mark.mark === 'waiting' ? 'waiting' : mark.mark === 'unpaid' ? 'unpaid-leave' : 'leave'} to={mark.requestId ? leavePath(mark.requestId) : undefined} />
            ))}
            {free.map((text) => <HrText key={text} tone="muted">{text}</HrText>)}
            <Button label="Who is away on this day" icon="people-outline" variant="ghost" size="sm" fullWidth={false} onPress={() => router.push(awayPage(chosen, shop))} />
          </HrSection>
        </>
      )}
    </ScrollView>
  );
}

/** The month of one person in words: what is a row of 31 columns on the website. */
function PersonMonth({ row }: { row: CalendarRow }) {
  const { text, lines, facts } = personMonth(row);
  return (
    <HrFold title={row.name} summary={`${row.employeeCode}. ${text}`} statuses={row.waiting.length > 0 ? ['waiting'] : []}>
      {lines.map(({ requestId, mark, text: what }) => (
        <HrRow key={`${requestId} ${what}`} title={what} text={mark === 'waiting' ? MARK_TEXT.waiting : undefined} to={leavePath(requestId)} />
      ))}
      {facts.map(({ label, value }) => <DetailField key={label} label={label} value={value} />)}
      {lines.length === 0 && facts.length === 0 ? <HrText tone="muted">Nothing in this month.</HrText> : null}
      <Button label="Open the employee" icon="person-outline" variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`Open the employee ${row.name}`} onPress={() => openHrAddress(employeePath(row.employeeId))} />
    </HrFold>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  content: { gap: spacing.md },
});
