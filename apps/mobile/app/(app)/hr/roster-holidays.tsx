import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { Stack } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { HrAttendanceOnly } from '@/components/hr/HrAttendanceOnly';
import { HrHolidaySheet, HrRemoveHolidaySheet } from '@/components/hr/HrHolidaySheets';
import { HrFoldedRow, HrList } from '@/components/hr/HrList';
import { HrSection, HrText } from '@/components/hr/HrParts';
import { HrRosterTabs } from '@/components/hr/HrRosterTabs';
import { HrTopButton } from '@/components/hr/HrTopButton';
import { Button, Screen } from '@/components/ui';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrSender } from '@/hooks/use-hr-answers';
import { SETUP_CHANGES, useHrHolidays, useHrMayPlan } from '@/hooks/use-hr-roster';
import { useWholeList } from '@/hooks/use-whole-list';
import { ID } from '@/lib/hr/address';
import { companyToday } from '@/lib/hr/clock';
import { holidayLines, paidHolidaysText, yearsAround } from '@/lib/hr/holiday-text';
import type { Holiday } from '@/lib/hr/roster-types';
import { HOLIDAY_WORDS } from '@/lib/hr/roster-words';

/** The paid holidays of a year. `edit=new` opens the window for a new one, and `edit=<id>` the one that changes a holiday. */
export default function HrHolidaysScreen() {
  return (
    <Screen style={styles.screen}>
      <HrAttendanceOnly forReaders>
        <Holidays />
      </HrAttendanceOnly>
    </Screen>
  );
}

const holidayId = ({ id }: Holiday) => id;

function Holidays() {
  const today = companyToday();
  const { mayPlan } = useHrMayPlan();
  const years = yearsAround(today);
  const thisYear = today.slice(0, 4);
  const { asked, change } = useHrAddress({ year: years.map(String), edit: ID }, ['year', 'edit']);
  const year = Number(asked.year ?? thisYear);
  const holidays = useHrHolidays(year);
  const { data } = holidays;
  const list = useWholeList(holidays, data?.holidays ?? [], holidayId);
  const sender = useHrSender(SETUP_CHANGES);
  const [removing, setRemoving] = useState<Holiday | null>(null);

  // A save sends all of a holiday, so the window starts only from holidays that were read after it was asked for. Once it is open it
  // stays, also when a later reading fails.
  const [askedAt, setAskedAt] = useState(() => Date.now());
  const isRead = holidays.dataUpdatedAt >= askedAt;

  const showYear = (next: string, edit = '') => change({ year: next === thisYear ? '' : next, edit });
  const edited = isRead ? data?.holidays.find(({ id }) => id === asked.edit) : undefined;
  function edit(id: string) {
    setAskedAt(Date.now());
    change({ edit: id });
    void holidays.refetch();
  }
  const paid = data ? paidHolidaysText(data) : '';

  return (
    <>
      <Stack.Screen options={{ headerRight: mayPlan ? () => <HrTopButton label="Add holiday" icon="add" onPress={() => change({ edit: 'new' })} /> : undefined }} />
      <HrRosterTabs tab="/hr/roster/holidays" />
      <HrList
        list={list}
        part={String(year)}
        about="the holidays"
        header={<HrText tone="muted">{`${HOLIDAY_WORDS.about} ${paid}`}</HrText>}
        empty={{ icon: 'star-outline', title: `No holidays in ${year} yet`, message: `${mayPlan ? HOLIDAY_WORDS.addThem : HOLIDAY_WORDS.listedHere}\n\n${paid}` }}
        renderItem={(holiday) => (mayPlan ? (
          <HrFoldedRow title={holiday.name} text={holidayLines(holiday).join('\n')} facts={[]}>
            <Button label="Edit" icon="create-outline" variant="secondary" size="sm" fullWidth={false} loading={holiday.id === asked.edit && !isRead && holidays.isFetching} accessibilityLabel={`Edit ${holiday.name}`} onPress={() => edit(holiday.id)} />
            <Button label="Remove" variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`Remove ${holiday.name}`} onPress={() => setRemoving(holiday)} />
          </HrFoldedRow>
        ) : (
          <HrSection title={holiday.name}><HrText tone="muted">{holidayLines(holiday).join('\n')}</HrText></HrSection>
        ))}
      >
        <FilterChips value={String(year)} onChange={(next) => showYear(next)} options={years.map((one) => ({ value: String(one), label: String(one) }))} />
      </HrList>
      {data && mayPlan && (edited || asked.edit === 'new') ? (
        <HrHolidaySheet key={asked.edit} holiday={edited ?? null} year={year} shops={data.shops} sender={sender} onSaved={(date) => showYear(date.slice(0, 4))} onClose={() => change({ edit: '' })} />
      ) : null}
      {mayPlan && removing ? <HrRemoveHolidaySheet holiday={removing} sender={sender} onClose={() => setRemoving(null)} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
});
