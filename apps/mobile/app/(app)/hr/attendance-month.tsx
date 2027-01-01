import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { HrAttendanceOnly } from '@/components/hr/HrAttendanceOnly';
import { HrCorrectManySheet } from '@/components/hr/HrCorrectManySheet';
import { HrDateOfAll } from '@/components/hr/HrDateOfAll';
import { HrFilterLine, HrList, HrListBar } from '@/components/hr/HrList';
import { HrListTools } from '@/components/hr/HrListTools';
import { HrMonthFilterSheet } from '@/components/hr/HrMonthFilterSheet';
import { HrMonthRow } from '@/components/hr/HrMonthRow';
import { HrButtons } from '@/components/hr/HrParts';
import { HrMonthField } from '@/components/hr/HrSteppers';
import { showToast } from '@/components/Toast';
import { Button, Screen } from '@/components/ui';
import { useHrAddress } from '@/hooks/use-hr-address';
import { useHrSender } from '@/hooks/use-hr-answers';
import { fetchHrAttendanceMonth, useHrAttendanceMonth, useHrClosingMonths, type MonthAsked } from '@/hooks/use-hr-attendance';
import { useHrExport } from '@/hooks/use-hr-export';
import { useHrLeaveOn, useHrSettingKeys, useHrShopText } from '@/hooks/use-hr-setup';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { getApiErrorMessage } from '@/lib/api-error';
import { ID, MONTH } from '@/lib/hr/address';
import { chosenText, dateOfAll, mayChooseDays, monthDays, monthFile, monthIn, MONTH_WORDS, toggleDays, withoutDays, type ChosenDay, type ChosenDays } from '@/lib/hr/attendance-month';
import type { MonthRow } from '@/lib/hr/attendance-types';
import { companyToday } from '@/lib/hr/clock';
import { formatDay } from '@/lib/hr/dates';
import { attendanceExported } from '@/lib/hr/export-record';
import { refOf, type PersonRef } from '@/lib/hr/people';

/**
 * Every day of a month, person by person, and the same change for many days at once. The month, the shop and the person stand
 * in the address: `person` shows one employee alone, with the calendar open.
 */
export default function HrAttendanceMonthScreen() {
  return (
    <Screen style={styles.screen}>
      <HrAttendanceOnly>
        <Month />
      </HrAttendanceOnly>
    </Screen>
  );
}

const NONE_CHOSEN: ChosenDays = new Map();
/** The chosen days belong to the month and the people on the page, and go when it shows others: what is not in sight must not be changed. */
type Choice = { place: string; days: ChosenDays };
const personIn = (row: MonthRow | undefined): PersonRef | null => (row ? refOf({ id: row.employeeId, name: row.name, employeeCode: row.employeeCode }) : null);

function Month() {
  const today = companyToday();
  const readOnly = useReadOnlyPlan();
  const { asked: address, change, isFiltered, showAll } = useHrAddress({ month: MONTH, shop: ID, person: ID }, ['month']);
  const month = monthIn(address.month, today);
  const employeeId = address.person;
  const asked: MonthAsked = { month, shopId: employeeId ? undefined : address.shop, employeeId };
  const place = JSON.stringify(asked);
  const list = useHrAttendanceMonth(asked);
  const shopText = useHrShopText('attendance', address.shop);
  const hasLeave = useHrLeaveOn().data?.available === true;
  const closesMonths = useHrSettingKeys().data?.includes('CLOSE_FROM') === true;
  const closing = useHrClosingMonths(closesMonths).data?.find((one) => one.month === month);
  const sender = useHrSender();
  const { exporting, exportList } = useHrExport();

  const [filtering, setFiltering] = useState(false);
  /** Who was chosen in the filter: a month in which they do not work has no row with their name. */
  const [picked, setPicked] = useState<PersonRef | null>(null);
  const [choice, setChoice] = useState<Choice | null>(null);
  /** The days in the window that changes them. It keeps them, also when the page shows others. */
  const [changing, setChanging] = useState<ChosenDay[] | null>(null);
  const [finding, setFinding] = useState(false);

  /** Null while days are opened, not chosen. */
  const chosen = choice?.place === place ? choice.days : null;
  const mayChoose = !readOnly && mayChooseDays({ month, today, closing });
  const person = employeeId ? personIn(list.rows[0]) ?? (picked?.id === employeeId ? picked : null) : null;
  const shownText = employeeId ? `Only ${person?.name ?? 'one person'}` : shopText;

  /** Not when the page shows something else by now. */
  const changeChoice = (next: (days: ChosenDays) => ChosenDays) => setChoice((now) => (now?.place === place ? { place, days: next(now.days) } : now));
  const toggle = (days: ChosenDay[]) => changeChoice((now) => toggleDays(now, days));
  function showOther(go: () => void) {
    setChoice(null);
    go();
  }
  const showEverybody = () => showOther(showAll);

  /** Also of the people further down, whom the page has not loaded yet. */
  async function chooseDate(date: string) {
    setFinding(true);
    try {
      const days = dateOfAll(await fetchHrAttendanceMonth(asked), date);
      if (days.length > 0) toggle(days);
      else showToast(`${formatDay(date)} is a working day for nobody here`, 'info');
    } catch (error) {
      showToast(getApiErrorMessage(error, 'Could not choose this date. Try again.'), 'error');
    } finally {
      setFinding(false);
    }
  }

  const share = () => {
    const { first, last } = monthDays(month);
    void exportList({ rows: () => fetchHrAttendanceMonth(asked), record: (rows) => attendanceExported({ from: first, to: last, shopId: asked.shopId }, rows), file: (rows) => monthFile(rows, month, hasLeave) });
  };

  return (
    <>
      <HrList
        list={list}
        part={place}
        about="the month"
        renderItem={(row) => <HrMonthRow row={row} today={today} isAlone={employeeId !== undefined} choosing={chosen ? { chosen, onToggle: toggle } : undefined} />}
        // The line above says what is shown, and how to show everybody.
        empty={
          employeeId
            ? { icon: 'person-outline', title: 'They do not work here in this month', message: 'Choose another month, or show everybody.', actionLabel: 'Show everybody', onAction: showEverybody }
            : { icon: 'people-outline', ...MONTH_WORDS.nobodyHere }
        }
        header={
          <HrListTools hint={chosen ? MONTH_WORDS.howToChoose : MONTH_WORDS.about} exporting={exporting} onExport={share}>
            {chosen ? <HrDateOfAll month={month} today={today} loading={finding} onPick={(date) => void chooseDate(date)} /> : null}
            {chosen && chosen.size > 0 ? <Button label="Clear" variant="ghost" size="sm" fullWidth={false} accessibilityLabel="Clear what is chosen" onPress={() => changeChoice(() => NONE_CHOSEN)} /> : null}
            {!chosen && mayChoose ? <Button label={MONTH_WORDS.change} icon="create-outline" size="sm" fullWidth={false} onPress={() => setChoice({ place, days: NONE_CHOSEN })} /> : null}
          </HrListTools>
        }
        bar={chosen ? (
          <HrListBar words={chosen.size > 0 ? chosenText(chosen.size) : 'No day chosen yet'}>
            <Button label={MONTH_WORDS.stop} variant="ghost" size="sm" fullWidth={false} onPress={() => setChoice(null)} />
            <Button label={MONTH_WORDS.changeThem} size="sm" fullWidth={false} disabled={chosen.size === 0 || finding} onPress={() => setChanging([...chosen.values()])} />
          </HrListBar>
        ) : undefined}
      >
        <HrMonthField value={month} max={today.slice(0, 7)} onChange={(next) => showOther(() => change({ month: next }))} />
        <HrFilterLine shown={shownText} isFiltered={isFiltered} onShowAll={showEverybody} onFilter={() => setFiltering(true)} about="the month" />
        {/* A month without anybody can be wanted as a file too. */}
        {list.view === 'empty' && !employeeId ? <HrButtons><Button label="Export" icon="share-outline" variant="secondary" size="sm" fullWidth={false} loading={exporting} accessibilityLabel="Export this list as a file" onPress={share} /></HrButtons> : null}
      </HrList>
      {filtering ? (
        <HrMonthFilterSheet
          shop={employeeId ? undefined : address.shop}
          person={person}
          onShow={(next) => {
            setPicked(next.person ?? null);
            showOther(() => change({ shop: next.shop ?? '', person: next.person?.id ?? '' }));
          }}
          onClose={() => setFiltering(false)}
        />
      ) : null}
      {changing ? <HrCorrectManySheet days={changing} sender={sender} onSaved={(done) => changeChoice((now) => withoutDays(now, done))} onClose={() => setChanging(null)} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
});
