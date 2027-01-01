import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { Stack } from 'expo-router';
import { HrActionSheet } from '@/components/hr/HrActionSheet';
import { HrAssignSheet } from '@/components/hr/HrAssignSheet';
import { HrAttendanceOnly } from '@/components/hr/HrAttendanceOnly';
import { HrList } from '@/components/hr/HrList';
import { HrText } from '@/components/hr/HrParts';
import { HrRosterRow, type RosterActions } from '@/components/hr/HrRosterRow';
import { HrRosterTabs } from '@/components/hr/HrRosterTabs';
import { HrShopSheet } from '@/components/hr/HrShopSheet';
import { HrTopButton } from '@/components/hr/HrTopButton';
import { HrWeekStepper } from '@/components/hr/HrWeekStepper';
import { Screen } from '@/components/ui';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrSender } from '@/hooks/use-hr-answers';
import { ROSTER_CHANGES, useHrRosterWeek } from '@/hooks/use-hr-roster';
import { useHrShopText } from '@/hooks/use-hr-setup';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { ID } from '@/lib/hr/address';
import { startDay, startEmpty, startUsual, takeBackUsualRequest, type AssignStart } from '@/lib/hr/assign-form';
import { companyToday, isRealDay } from '@/lib/hr/clock';
import { addDays, eachDay, formatDate, formatDayShort } from '@/lib/hr/dates';
import { usualText, weekIn } from '@/lib/hr/roster-text';
import type { RosterRow, UsualShift } from '@/lib/hr/roster-types';
import { ASSIGN_WORDS, ROSTER_WORDS } from '@/lib/hr/roster-words';
import { NO_SHOP } from '@/lib/hr/shop-types';

/**
 * Who works which shift in a week. The week (its Monday), one of its days, the shop and the search stand in the address, and
 * `assign=yes` opens the window that gives shifts.
 */
export default function HrRosterScreen() {
  return (
    <Screen style={styles.screen}>
      <HrAttendanceOnly>
        <Roster />
      </HrAttendanceOnly>
    </Screen>
  );
}

const WHOLE_WEEK = 'Whole week';
const ADDRESS = { week: isRealDay, day: isRealDay, shop: ID, q: 'search', assign: ['yes'] } as const;

function Roster() {
  const today = companyToday();
  const readOnly = useReadOnlyPlan();
  const { asked, change, showAll } = useHrAddress(ADDRESS, ['week', 'day', 'assign']);
  const { shop, q: search } = asked;
  const week = weekIn(asked.week, today);
  const days = eachDay(week, addDays(week, 6));
  const day = days.find((one) => one === asked.day);
  const list = useHrRosterWeek({ week, shopId: shop, search });
  const sender = useHrSender(ROSTER_CHANGES);
  const [pressed, setPressed] = useState<AssignStart | null>(null);
  const [takingBack, setTakingBack] = useState<{ row: RosterRow; usual: UsualShift } | null>(null);
  const [filtering, setFiltering] = useState(false);
  const shopText = useHrShopText('attendance', shop);

  const start = pressed ?? (asked.assign && !readOnly ? startEmpty(today) : null);
  const actions: RosterActions | undefined = readOnly ? undefined : {
    openDay: (row, one) => setPressed(startDay(row, one, today)),
    changeUsual: (row) => setPressed(startUsual(row, today)),
    takeBack: (row, usual) => setTakingBack({ row, usual }),
  };
  function closeAssign() {
    setPressed(null);
    if (asked.assign) change({ assign: '' });
  }
  /** Without a week in the address the page is about this one, also when it is opened again next week. */
  const showWeek = (monday: string) => change({ week: monday === weekIn(undefined, today) ? '' : monday, day: '' });

  const nameOf = (one: string) => (one === today ? `${formatDayShort(one)}, today` : formatDayShort(one));

  return (
    <>
      <Stack.Screen options={{ headerRight: readOnly ? undefined : () => <HrTopButton label={ASSIGN_WORDS.title} icon="add" onPress={() => setPressed(startEmpty(today))} /> }} />
      <HrRosterTabs tab="/hr/roster" />
      <HrList
        list={list}
        part={JSON.stringify([week, shop, search])}
        about="the roster"
        renderItem={(row) => <HrRosterRow row={row} today={today} day={day} isAlone={search !== undefined && list.rows.length === 1} actions={actions} />}
        header={<HrText tone="muted">{ROSTER_WORDS.about}</HrText>}
        search={{ value: search, placeholder: 'Search by name or number', onSearch: (q) => change({ q }) }}
        // What is filtered is said in the line above the rows, and an empty shop has words of its own.
        shown={`${shopText}, ${day ? nameOf(day) : WHOLE_WEEK.toLowerCase()}`}
        onFilter={() => setFiltering(true)}
        isFiltered={search !== undefined}
        onShowAll={showAll}
        empty={{ icon: 'people-outline', ...(shop === NO_SHOP ? ROSTER_WORDS.everybodyHasShop : shop ? ROSTER_WORDS.nobodyAtShop : ROSTER_WORDS.nobodyHere) }}
      >
        <HrWeekStepper value={week} onChange={showWeek} />
      </HrList>
      {filtering ? <HrShopSheet title="Filter the roster" start={{ shop: shop ?? '', day: day ?? '' }} days={[{ value: '', label: WHOLE_WEEK }, ...days.map((one) => ({ value: one, label: nameOf(one) }))]} onShow={change} onClose={() => setFiltering(false)} /> : null}
      {start ? <HrAssignSheet key={start.about} start={start} rows={list.rows} sender={sender} onClose={closeAssign} /> : null}
      {takingBack ? (
        <HrActionSheet
          title={ASSIGN_WORDS.takeBack}
          about={takingBack.row.name}
          follows={[`From ${formatDate(takingBack.usual.from)} the usual shift was to be ${usualText(takingBack.usual)}. Without this change it stays as it is before that day.`]}
          label="Take back"
          danger
          done="Change taken back"
          busy={sender.isBusy(takingBack.row.employeeId)}
          save={async () => (await sender.send([takingBack.row.employeeId], takeBackUsualRequest(takingBack.usual))) && { problem: null }}
          onClose={() => setTakingBack(null)}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
});
