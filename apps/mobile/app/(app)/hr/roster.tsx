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
import { showToast } from '@/components/Toast';
import { Screen } from '@/components/ui';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrSender } from '@/hooks/use-hr-answers';
import { readRosterRow, ROSTER_CHANGES, useHrMayPlan, useHrRosterWeek } from '@/hooks/use-hr-roster';
import { useHrShopText } from '@/hooks/use-hr-setup';
import type { PagedList } from '@/hooks/use-paged-list';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { getApiErrorMessage } from '@/lib/api-error';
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
 * `assign=yes` opens the window that gives shifts. `person`: of those that the search finds only this one.
 */
export default function HrRosterScreen() {
  return (
    <Screen style={styles.screen}>
      <HrAttendanceOnly forReaders>
        <Roster />
      </HrAttendanceOnly>
    </Screen>
  );
}

/** The server finds people by a part of their name only, and others can have the same one. */
function onlyOne(found: PagedList<RosterRow>, employeeId: string): PagedList<RosterRow> {
  const rows = found.rows.filter((row) => row.employeeId === employeeId);
  return { ...found, rows, view: found.view === 'rows' && rows.length === 0 ? 'empty' : found.view };
}

const WHOLE_WEEK = 'Whole week';
const ADDRESS = { week: isRealDay, day: isRealDay, shop: ID, q: 'search', person: ID, assign: ['yes'] } as const;

function Roster() {
  const today = companyToday();
  const { mayPlan } = useHrMayPlan();
  const screenOpen = useScreenOpen();
  const { asked, change, showAll } = useHrAddress(ADDRESS, ['week', 'day', 'assign']);
  const { shop, q: search, person } = asked;
  const week = weekIn(asked.week, today);
  const days = eachDay(week, addDays(week, 6));
  const day = days.find((one) => one === asked.day);
  const found = useHrRosterWeek({ week, shopId: shop, search });
  const list = person ? onlyOne(found, person) : found;
  const sender = useHrSender(ROSTER_CHANGES);
  const [pressed, setPressed] = useState<AssignStart | null>(null);
  const [takingBack, setTakingBack] = useState<{ row: RosterRow; usual: UsualShift } | null>(null);
  const [filtering, setFiltering] = useState(false);
  /** Whose usual shift is read for its window. */
  const [reading, setReading] = useState<string | null>(null);
  const shopText = useHrShopText('attendance', shop);

  const start = !mayPlan ? null : pressed ?? (asked.assign ? startEmpty(today) : null);
  /** A save sends the shift and the days off together, so the window starts from the row as it is now. */
  async function changeUsual(row: RosterRow) {
    setReading(row.employeeId);
    try {
      const now = await readRosterRow(row, week);
      // Another window that was opened meanwhile stays.
      if (screenOpen()) setPressed((open) => open ?? startUsual(now ?? row, today));
    } catch (error) {
      showToast(getApiErrorMessage(error, 'Could not load the usual shift. Try again.'), 'error');
    } finally {
      setReading(null);
    }
  }
  const actions: RosterActions | undefined = mayPlan ? {
    openDay: (row, one) => setPressed(startDay(row, one, today)),
    changeUsual: (row) => void changeUsual(row),
    reading,
    takeBack: (row, usual) => setTakingBack({ row, usual }),
  } : undefined;
  function closeAssign() {
    setPressed(null);
    if (asked.assign) change({ assign: '' });
  }
  /** Without a week in the address the page is about this one, also when it is opened again next week. */
  const showWeek = (monday: string) => change({ week: monday === weekIn(undefined, today) ? '' : monday, day: '' });

  const nameOf = (one: string) => (one === today ? `${formatDayShort(one)}, today` : formatDayShort(one));

  return (
    <>
      <Stack.Screen options={{ headerRight: mayPlan ? () => <HrTopButton label={ASSIGN_WORDS.title} icon="add" onPress={() => setPressed(startEmpty(today))} /> : undefined }} />
      <HrRosterTabs tab="/hr/roster" />
      <HrList
        list={list}
        part={JSON.stringify([week, shop, search, person])}
        about="the roster"
        renderItem={(row) => <HrRosterRow row={row} today={today} day={day} isAlone={search !== undefined && list.rows.length === 1} actions={actions} />}
        header={<HrText tone="muted">{ROSTER_WORDS.about}</HrText>}
        search={{ value: search, placeholder: 'Search by name or number', onSearch: (q) => change({ q, person: '' }) }}
        // What is filtered is said in the line above the rows, and an empty shop has words of its own.
        shown={`${person ? `Only ${list.rows[0]?.name ?? 'one person'}` : shopText}, ${day ? nameOf(day) : WHOLE_WEEK.toLowerCase()}`}
        onFilter={() => setFiltering(true)}
        isFiltered={search !== undefined || person !== undefined}
        onShowAll={showAll}
        empty={{ icon: 'people-outline', ...(shop === NO_SHOP ? ROSTER_WORDS.everybodyHasShop : shop ? ROSTER_WORDS.nobodyAtShop : ROSTER_WORDS.nobodyHere) }}
      >
        <HrWeekStepper value={week} onChange={showWeek} />
      </HrList>
      {filtering ? <HrShopSheet title="Filter the roster" start={{ shop: shop ?? '', day: day ?? '' }} days={[{ value: '', label: WHOLE_WEEK }, ...days.map((one) => ({ value: one, label: nameOf(one) }))]} onShow={(shown) => change({ ...shown, person: '' })} onClose={() => setFiltering(false)} /> : null}
      {start ? <HrAssignSheet key={start.about} start={start} rows={list.rows} sender={sender} onClose={closeAssign} /> : null}
      {mayPlan && takingBack ? (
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
