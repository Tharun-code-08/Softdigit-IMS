import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { router, Stack, useIsFocused, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { HrAttendanceOnly } from '@/components/hr/HrAttendanceOnly';
import { HrDayRow } from '@/components/hr/HrDayRow';
import { HrEnterByHandSheet } from '@/components/hr/HrEnterByHandSheet';
import { HrList, HrListBar } from '@/components/hr/HrList';
import { HrListTools } from '@/components/hr/HrListTools';
import { HrButtons } from '@/components/hr/HrParts';
import { HrShopSheet } from '@/components/hr/HrShopSheet';
import { HrDayStepper } from '@/components/hr/HrSteppers';
import { HrTopButton } from '@/components/hr/HrTopButton';
import { SelectSheet } from '@/components/SelectSheet';
import { Button, Screen } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useHrAttendanceDay } from '@/hooks/use-hr-attendance';
import { useHrExport } from '@/hooks/use-hr-export';
import { useHrShopText } from '@/hooks/use-hr-setup';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useWholeList } from '@/hooks/use-whole-list';
import { DAY, ID } from '@/lib/hr/address';
import { dayFile, DAY_WORDS, groupChips, GROUP_NAMES, peopleShown } from '@/lib/hr/attendance-day';
import type { PlacedRow } from '@/lib/hr/attendance-types';
import { companyToday, dayIn } from '@/lib/hr/clock';
import { attendanceExported } from '@/lib/hr/export-record';
import { dayPage, monthPage } from '@/lib/hr/hr-pages';
import { refOf, type PersonRef } from '@/lib/hr/people';

/** Who is in, late, off or missing on a day, and what HR has to look at. The day, the shop, the group and the search stand in the address. */
export default function HrAttendanceScreen() {
  return (
    <Screen style={styles.screen}>
      <HrAttendanceOnly>
        <Attendance />
      </HrAttendanceOnly>
    </Screen>
  );
}

const BY_HAND = 'BY_HAND';
/** What else there is for one person of the list, besides the day that a tap opens. */
const MENU = [{ value: BY_HAND, label: 'Enter by hand' }, { value: 'MONTH', label: 'Open the month' }];
const idOf = ({ employeeId }: PlacedRow) => employeeId;

function Attendance() {
  const today = companyToday();
  const isInFront = useIsFocused();
  const readOnly = useReadOnlyPlan();
  const mayOpenPhotos = useHrRights().holds('attendance:private');
  const { asked, change } = useHrAddress({ date: DAY, shop: ID, show: GROUP_NAMES, q: 'search' }, ['date']);
  const date = dayIn(asked.date, today);
  const { shop: shopId, show: group, q: search = '' } = asked;
  const attendance = useHrAttendanceDay({ date, shopId, isInFront, isLive: date === today });
  const sender = useHrSender();
  const { exporting, exportList } = useHrExport();
  /** The window for times by hand, with the person it is about when a row opened it. */
  const [byHand, setByHand] = useState<{ person: PersonRef | null } | null>(null);
  const [menuOf, setMenuOf] = useState<PlacedRow | null>(null);
  const [isFromZ, setFromZ] = useState(false);
  const [filtering, setFiltering] = useState(false);
  const shopText = useHrShopText('attendance', shopId);
  /** Who is chosen for a file. Null while a tap opens the day. */
  const [chosen, setChosen] = useState<ReadonlySet<string> | null>(null);

  const all = attendance.data;
  const shown = peopleShown(all ?? [], { group, search });
  // The server sends them by name.
  const list = useWholeList(attendance, isFromZ ? [...shown].reverse() : shown, idOf);
  const chosenRows = chosen ? (all ?? []).filter((row) => chosen.has(row.employeeId)) : [];

  /** Another day or another shop has other people. */
  function show(next: { date?: string; shop?: string }) {
    setChosen(null);
    change(next);
  }
  const choose = (id: string) =>
    setChosen((now) => {
      const next = new Set(now);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const share = (rows: PlacedRow[]) =>
    void exportList({ rows: async () => rows, record: (people) => attendanceExported({ from: date, to: date, shopId }, people), file: (people) => dayFile(people, date) });

  const others = (
    <>
      <Button label="Month" icon="calendar-outline" variant="ghost" size="sm" fullWidth={false} accessibilityLabel="Open the month" onPress={() => router.push(monthOf(date, shopId))} />
      {mayOpenPhotos ? <Button label="Selfie check" icon="camera-outline" variant="ghost" size="sm" fullWidth={false} onPress={() => router.push(selfiesOf(date))} /> : null}
    </>
  );
  function choseInMenu(row: PlacedRow, what: string) {
    if (what === BY_HAND) setByHand({ person: refOf({ id: row.employeeId, name: row.name, employeeCode: row.employeeCode }) });
    else router.push(monthPage({ employeeId: row.employeeId, date }));
  }

  const empty = search
    ? { icon: 'search-outline' as const, title: `${DAY_WORDS.nobodyCalled.title}${search}”`, message: DAY_WORDS.nobodyCalled.message, actionLabel: DAY_WORDS.nobodyCalled.action, onAction: () => change({ q: '' }) }
    : all?.length
      ? { icon: 'filter-outline' as const, title: DAY_WORDS.nobodyInGroup.title, message: DAY_WORDS.nobodyInGroup.message, actionLabel: DAY_WORDS.nobodyInGroup.action, onAction: () => change({ show: '' }) }
      : { icon: 'people-outline' as const, ...DAY_WORDS.nobodyHere };

  return (
    <>
      <Stack.Screen options={{ headerRight: readOnly ? undefined : () => <HrTopButton label="Enter by hand" icon="create-outline" onPress={() => setByHand({ person: null })} /> }} />
      <HrList
        list={list}
        part={JSON.stringify([date, shopId, group, search, isFromZ])}
        about="attendance"
        renderItem={(row) => <HrDayRow row={row} isChosen={chosen?.has(row.employeeId)} onPress={() => (chosen ? choose(row.employeeId) : router.push(dayPage({ employeeId: row.employeeId, date })))} onMore={() => setMenuOf(row)} />}
        // The chips say what is shown, and each empty list says how to see more.
        empty={empty}
        shown={shopText}
        onFilter={() => setFiltering(true)}
        search={{ value: search, placeholder: 'Search by name', onSearch: (q) => change({ q }) }}
        header={
          <HrListTools hint={DAY_WORDS.about} exporting={exporting} onExport={() => share(shown)}>
            {others}
            <Button label={isFromZ ? 'From A to Z' : 'From Z to A'} icon="swap-vertical-outline" variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`Sort the names ${isFromZ ? 'from A to Z' : 'from Z to A'}`} onPress={() => setFromZ(!isFromZ)} />
            {chosen ? null : <Button label="Choose people" variant="ghost" size="sm" fullWidth={false} accessibilityLabel="Choose people for a file" onPress={() => setChosen(new Set())} />}
          </HrListTools>
        }
        bar={chosen ? (
          <HrListBar words={`${chosenRows.length} selected`}>
            <Button label="Cancel" variant="ghost" size="sm" fullWidth={false} accessibilityLabel="Stop choosing people" onPress={() => setChosen(null)} />
            <Button label="Export selected" icon="share-outline" size="sm" fullWidth={false} loading={exporting} disabled={chosenRows.length === 0} onPress={() => share(chosenRows)} />
          </HrListBar>
        ) : undefined}
      >
        {/* Without a day in the address the page is about today, also when it is opened again tomorrow. */}
        <HrDayStepper value={date} max={today} onChange={(next) => show({ date: next === today ? '' : next })} />
        <FilterChips value={group ?? ''} onChange={(next) => change({ show: next })} options={groupChips(all, group).map(({ value, label, count }) => ({ value, label: count === undefined ? label : `${label} (${count})` }))} />
        {list.view === 'empty' ? <HrButtons>{others}</HrButtons> : null}
      </HrList>
      {filtering ? <HrShopSheet title="Filter the list" start={{ shop: shopId ?? '', day: '' }} onShow={({ shop }) => show({ shop })} onClose={() => setFiltering(false)} /> : null}
      <SelectSheet visible={menuOf !== null} title={menuOf?.name ?? ''} value="" options={readOnly ? MENU.filter(({ value }) => value !== BY_HAND) : MENU} onSelect={(what) => menuOf && choseInMenu(menuOf, what)} onClose={() => setMenuOf(null)} />
      {byHand ? <HrEnterByHandSheet start={date} person={byHand.person} sender={sender} onClose={() => setByHand(null)} /> : null}
    </>
  );
}

const monthOf = (date: string, shop?: string) => ({ pathname: '/hr/attendance-month', params: { month: date.slice(0, 7), ...(shop ? { shop } : {}) } }) as unknown as Href;
const selfiesOf = (date: string) => ({ pathname: '/hr/attendance-selfies', params: { date } }) as unknown as Href;

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
});
