import { useState, type ReactElement } from 'react';
import { router } from 'expo-router';
import { HrFromAttendance, HrMonthCloseButton } from '@/components/hr/HrInputParts';
import { HrHeadedList } from '@/components/hr/HrHeadedList';
import { HrOpenCard } from '@/components/hr/HrOpenCard';
import { HrNotUpToDate, HrText } from '@/components/hr/HrParts';
import { HrMonthChoice } from '@/components/hr/HrPayFields';
import { HrRunInputsCard } from '@/components/hr/HrRunInputsCard';
import { HrRunNotices } from '@/components/hr/HrRunParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { SearchBar } from '@/components/SearchBar';
import { Button } from '@/components/ui';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useRunInputs } from '@/hooks/use-hr-pay-inputs';
import { usePayRights } from '@/hooks/use-hr-payroll';
import { useWholeList } from '@/hooks/use-whole-list';
import { formatMonth } from '@/lib/hr/dates';
import { hrKeys } from '@/lib/hr/hr-keys';
import { inputsPage } from '@/lib/hr/hr-pages';
import { mayTypeNow } from '@/lib/hr/input-text';
import type { InputPerson, PayInputs } from '@/lib/hr/input-types';
import { foundIn, inputLines, nobodyText, personIn } from '@/lib/hr/number-form';
import { isOtherRun } from '@/lib/hr/payroll-format';
import type { FullRun } from '@/lib/hr/run-types';

type Props = {
  run: FullRun;
  isInFront: boolean;
  /** The month in the address, of a leaver or an extra run that pays several. */
  of: string | undefined;
  onMonth: (month: string) => void;
  sender: HrSender;
  /** Above the people, and away with them. */
  head: ReactElement;
};

const personId = ({ employee }: InputPerson) => employee.id;
/** More than these need a search. */
const MANY = 12;
/** So many cards at first: an extra run can have 200 people. */
const AT_ONCE = 10;

/** What is typed for everybody of a run, person by person. The website's part Inputs of payroll/month/MonthRun. */
export function HrRunInputs({ run, isInFront, of, onMonth, sender, head }: Props) {
  const { changes } = usePayRights();
  const { own, months, month, shown, read } = useRunInputs(run, of, isInFront);
  const [search, setSearch] = useState('');
  const isOther = isOtherRun(run);
  const isClosed = run.status !== 'DRAFT';
  const people = month === null ? [] : shown.data?.people ?? [];
  const typedHere = own.data?.run?.people ?? [];
  // The server says whose hours are missing.
  const missing = new Set((run.notCalculated ?? []).filter(({ reason }) => reason === 'HOURS_MISSING').map(({ employeeId }) => employeeId));
  const list = useWholeList(shown, foundIn(people, search), personId);

  const empty = people.length > 0
    ? { title: 'Nobody found', message: 'Nobody in this month fits the search.' }
    : month === null ? { title: 'No month to type for', message: 'What is typed above counts in this run.' } : nobodyText(month, run.ownerOnly === true);
  return (
    <HrHeadedList
      list={list}
      about="what is typed for this month"
      readAgain={hrKeys.payroll}
      empty={{ icon: 'people-outline', ...empty }}
      renderItem={(person) => <Row person={person} month={month ?? run.month} isClosed={isClosed} changes={changes} isMissing={missing.has(person.employee.id)} onOpen={() => router.push(inputsPage(run, { person: person.employee.id, of: isOther ? month ?? undefined : undefined, search: search.trim() }))} />}
      head={
        <>
          {head}
          {Math.max(people.length, typedHere.length) > MANY ? <SearchBar initial={search} placeholder="Search people" onSearch={setSearch} /> : null}
          {/* The list below is another answer, and says it by itself when it is old. */}
          {own !== shown ? <HrNotUpToDate query={own} /> : null}
          <Cards run={run} inputs={own.data} isFresh={own.isFresh} search={search} changes={changes} sender={sender} read={read} />
          {run.type === 'EXTRA' ? <HrText tone="muted">The pay of an open month comes with its monthly run, and what is typed for that month too.</HrText> : null}
          {months.length > 1 && month ? <HrMonthChoice months={months} value={month} onChange={onMonth} /> : null}
          {changes && month && people.some(({ state }) => state === 'APPROVED') ? <HrRunNotices notices={[{ tone: 'info', title: `The payroll of ${formatMonth(month)} is approved.`, message: 'A number that you put right here does not change it. Which run settles the difference stands on the page of each person.' }]} /> : null}
          {month && shown.data?.daysFrom === 'ATTENDANCE' ? (
            <>
              <HrFromAttendance />
              <HrMonthCloseButton month={month} />
            </>
          ) : null}
        </>
      }
    />
  );
}

/** Of a leaver or an extra run: what is typed for the run itself. */
function Cards({ run, inputs, isFresh, search, changes, sender, read }: { run: FullRun; inputs: PayInputs | null | undefined; isFresh: boolean; search: string; changes: boolean; sender: HrSender; read: (month: string) => Promise<PayInputs | null> }) {
  const [most, setMost] = useState(AT_ONCE);
  const found = new Set(foundIn(inputs?.people ?? [], search).map(personId));
  const typed = (inputs?.run?.people ?? []).filter(({ employeeId }) => found.has(employeeId));
  const more = typed.length - most;
  return (
    <>
      {typed.slice(0, most).map((one) => {
        const person = personIn(inputs, one.employeeId);
        return person ? <HrRunInputsCard key={one.employeeId} run={run} typed={one} employee={person.employee} mayType={changes && person.mayType && run.status === 'DRAFT'} isFresh={isFresh} sender={sender} read={read} /> : null;
      })}
      {more > 0 ? <Button label={`Show ${Math.min(more, AT_ONCE)} more`} variant="ghost" size="sm" onPress={() => setMost((now) => now + AT_ONCE)} /> : null}
    </>
  );
}

function Row({ person, month, isClosed, changes, isMissing, onOpen }: { person: InputPerson; month: string; isClosed: boolean; changes: boolean; isMissing: boolean; onOpen: () => void }) {
  const { employee: { name, employeeCode }, mayType } = person;
  const may = changes ? mayTypeNow(person, isClosed) : 'NOTHING';
  const { days, facts, warnings } = inputLines(person, month);
  return (
    <HrOpenCard title={name} about={`${employeeCode}, ${days}`} hint={may === 'NOTHING' ? 'Opens what is typed' : may === 'NUMBERS' ? 'Opens the page to put a number right' : 'Opens the page to type it in'} onPress={onOpen}>
      {facts.map((text) => <HrText key={text}>{text}</HrText>)}
      {isMissing ? <HrSheetText tone="problem">Hours are missing</HrSheetText> : null}
      {warnings.map((text) => <HrSheetText key={text} tone="warning">{text}</HrSheetText>)}
      {person.changedAfter ? <HrText tone="muted">A number was changed after the approval</HrText> : null}
      {changes && !mayType ? <HrText tone="muted">The Owner types this.</HrText> : null}
    </HrOpenCard>
  );
}
