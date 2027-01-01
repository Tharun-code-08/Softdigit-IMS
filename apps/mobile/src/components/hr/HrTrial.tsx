import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { HrAmountLine, HrTotals } from '@/components/hr/HrAmounts';
import { HrTextField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrHeadedList } from '@/components/hr/HrHeadedList';
import { HrButtons, HrLocked, HrText } from '@/components/hr/HrParts';
import { HrMonthChoice } from '@/components/hr/HrPayFields';
import { HrFold } from '@/components/hr/HrFold';
import { HrCompanyPart } from '@/components/hr/HrRunLists';
import { HrRunBar, HrRunNotices, HrStepNotice } from '@/components/hr/HrRunParts';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { SearchBar } from '@/components/SearchBar';
import { Button } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { usePayRights } from '@/hooks/use-hr-payroll';
import { useOnReturn } from '@/hooks/use-on-return';
import { useWholeList } from '@/hooks/use-whole-list';
import { getApiErrorMessage } from '@/lib/api-error';
import { isMonthClose, WHO_CLOSES } from '@/lib/hr/check-text';
import { formatMonth } from '@/lib/hr/dates';
import { hrKeys } from '@/lib/hr/hr-keys';
import { hrRouteFor } from '@/lib/hr/hr-links';
import { NUMBER_LABELS } from '@/lib/hr/input-text';
import { lineText, netChangeText } from '@/lib/hr/line-text';
import { daysInMonth, foundIn, nobodyText } from '@/lib/hr/number-form';
import { openHrAddress } from '@/lib/hr/open-page';
import { people as peopleText, rupees } from '@/lib/hr/payroll-format';
import { endsTrial, isAboutNumbers, isTypedHere, NUMBERS_GONE, trialAmount, trialNumbers, trialRequest, trialTotals, trialValues, typedTexts, withNumbers, type Numbers, type Trial, type TrialPerson, type TypedNumbers } from '@/lib/hr/trial-form';
import { spacing } from '@/theme';

const NOTHING: TypedNumbers = {};
const personId = ({ employee }: TrialPerson) => employee.id;
/** More than these need a search. */
const MANY = 12;

/**
 * One month before the start, worked out in the new way beside the present run, person by person. Nothing of it is stored: what is typed and what comes
 * out are only in the memory of this page. So it is worked out again when the page or the app comes back, as somebody's pay can be hidden meanwhile.
 * The website's payroll/trial/TrialPage.
 */
export function HrTrial({ month, months, onMonth }: { month: string; months: readonly string[]; onMonth: (month: string) => void }) {
  const { isOwner } = usePayRights();
  // Nothing changes by it, so nothing is read again.
  const sender = useHrSender([]);
  const [typed, setTyped] = useState(NOTHING);
  /** With the numbers that it was worked out with. */
  const [worked, setWorked] = useState<{ trial: Trial; used: TypedNumbers } | null>(null);
  const [problem, setProblem] = useState('');
  const [search, setSearch] = useState('');
  const [asking, setAsking] = useState<{ window: 'lines' | 'numbers'; person: TrialPerson } | null>(null);

  async function workOut() {
    setProblem('');
    const used = typed;
    try {
      const sent = await sender.send<Trial>([month], trialRequest(month, used));
      if (!sent) return;
      const { data } = sent;
      setWorked({ trial: data, used });
      // With the pay of now, and without whoever is gone.
      setAsking((now) => {
        const person = now && data.people.find(({ employee }) => employee.id === now.person.employee.id);
        return now && person ? { ...now, person } : null;
      });
    } catch (error) {
      // What was worked out before stays only while nobody has looked at it again.
      if (endsTrial(error)) {
        setWorked(null);
        setAsking(null);
      }
      if (isAboutNumbers(error)) setTyped(NOTHING);
      setProblem(isAboutNumbers(error) ? NUMBERS_GONE : `The month was not worked out. ${getApiErrorMessage(error, 'Try again.')}`);
    }
  }
  const workOutAgain = worked ? workOut : undefined;
  useOnReturn(() => void workOutAgain?.());

  const trial = worked?.trial;
  const people = trial?.people ?? [];
  const list = useWholeList({ data: trial ?? NOTHING, isError: false, isRefetchError: false, error: null, refetch: () => Promise.resolve() }, foundIn(people, search), personId);
  const isOld = worked !== null && worked.used !== typed;
  const open = people.filter(({ now }) => !now).length;
  const close = () => setAsking(null);
  return (
    <>
      <HrStepNotice text={problem} onClose={() => setProblem('')} />
      <HrHeadedList
        list={list}
        about="the month"
        readAgain={hrKeys.paySetup()}
        onPull={workOutAgain}
        empty={!trial ? { icon: 'calculator-outline', message: 'Work the month out to see it beside the present run.' } : people.length > 0 ? { icon: 'people-outline', title: 'Nobody found', message: 'Nobody in this month fits the search.' } : { icon: 'people-outline', ...nobodyText(month, false) }}
        renderItem={(person) => <Person person={person} month={month} numbers={typed[person.employee.id]} onLines={() => setAsking({ window: 'lines', person })} onType={() => setAsking({ window: 'numbers', person })} />}
        head={
          <>
            <HrText tone="muted">This is only a calculation. Nothing is saved.</HrText>
            <HrMonthChoice months={months} value={month} onChange={onMonth} />
            {trial ? (
              <>
                <HrRunNotices notices={trial.notes.map((title) => ({ tone: 'info', title }))} />
                {trial.hasRun ? null : <HrRunNotices notices={[{ tone: 'info', title: 'There is no run of this month to compare with.' }]} />}
                {isOwner ? null : <HrLocked>Whoever has pay that only the Owner sees is not in this list.</HrLocked>}
                <HrTotals totals={trialTotals(trial)} />
                {open > 0 ? <HrRunNotices notices={[{ tone: 'warning', title: `The month could not be worked out for ${peopleText(open)}, who ${open === 1 ? 'is' : 'are'} missing under "New".`, message: 'What is open stands under the name.' }]} /> : null}
                <HrCompanyPart paid={trial.employer} title="Paid by the company on top" about="None of it is taken from anybody's pay." />
                {people.length > MANY ? <SearchBar initial={search} placeholder="Search people" onSearch={setSearch} /> : null}
              </>
            ) : null}
          </>
        }
      />
      <HrRunBar words={isOld ? 'You typed something since. Work it out again to see it.' : ''}>
        <Button label="Work it out" variant={worked && !isOld ? 'secondary' : 'primary'} loading={sender.busy} onPress={() => void workOut()} />
      </HrRunBar>
      {asking?.window === 'lines' && asking.person.now ? <LinesSheet person={asking.person} now={asking.person.now} month={month} onClose={close} /> : null}
      {asking?.window === 'numbers' ? <NumbersSheet person={asking.person} month={month} numbers={typed[asking.person.employee.id]} onTake={(numbers) => setTyped((now) => withNumbers(now, asking.person.employee.id, numbers))} onClose={close} /> : null}
    </>
  );
}

function Person({ person, month, numbers, onLines, onType }: { person: TrialPerson; month: string; numbers: Numbers | undefined; onLines: () => void; onType: () => void }) {
  const { employee: { name, employeeCode }, employedDays, takes, said, causes, now, before } = person;
  const { answersApprovals } = useHrRights();
  const change = now ? netChangeText(now.net, before?.net) : '—';
  return (
    <HrFold title={name} summary={`${employeeCode}, ${employedDays} of ${daysInMonth(month)} days\nNew ${rupees(now?.net)}, before ${rupees(before?.net)}. Difference: ${change}`}>
      {typedTexts(numbers).map((text) => <HrText key={text} tone="muted">{`Typed: ${text}`}</HrText>)}
      {said.map(({ code, text, link }) => (
        <View key={code + text} style={styles.said}>
          <HrSheetText tone="warning">{text}</HrSheetText>
          {isTypedHere(code, person)
            ? <Button label="Type it in here" variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`Type it in here for ${name}`} onPress={onType} />
            : !answersApprovals && isMonthClose(link) ? <HrText tone="muted">{WHO_CLOSES}</HrText>
            : <Button label={hrRouteFor(link) ? 'Open' : 'Open on the website'} variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`Open what is open for ${name}`} onPress={() => openHrAddress(link)} />}
        </View>
      ))}
      {causes.map((cause) => <HrText key={cause} tone="muted">{cause}</HrText>)}
      <HrButtons>
        {now ? <Button label="Show the lines" variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Show the lines of ${name}`} onPress={onLines} /> : null}
        {takes.length > 0 ? <Button label="Type in" variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Type in for ${name}`} onPress={onType} /> : null}
      </HrButtons>
    </HrFold>
  );
}

/** The payslip as it would be, line by line. */
function LinesSheet({ person: { employee }, now, month, onClose }: { person: TrialPerson; now: NonNullable<TrialPerson['now']>; month: string; onClose: () => void }) {
  return (
    <HrSheet title={employee.name} subtitle={`${employee.employeeCode}, ${formatMonth(month)} on trial`} onClose={onClose} footer={<Button label="Done" size="sm" onPress={onClose} />}>
      <View>
        {now.lines.map((line, at) => <HrAmountLine key={at} label={line.name} amount={trialAmount(line)} note={line.detail ? lineText({ source: 'RULE', reason: null, detail: line.detail }) : undefined} />)}
        <HrAmountLine label="Net pay" amount={rupees(now.net)} isTotal />
      </View>
    </HrSheet>
  );
}

/** Days and hours for one person, which only this page uses. */
function NumbersSheet({ person: { employee, takes }, month, numbers, onTake, onClose }: { person: TrialPerson; month: string; numbers: Numbers | undefined; onTake: (numbers: Numbers) => void; onClose: () => void }) {
  const form = useHrForm({ start: trialValues(numbers), isTakenOnce: true });
  async function take() {
    const { numbers: taken, problems } = trialNumbers(takes, form.values);
    if (!(await form.submit(problems, () => Promise.resolve()))) return;
    onTake(taken);
    onClose();
  }
  return (
    <HrFormSheet title={employee.name} subtitle={`${formatMonth(month)}, only for this page`} form={form} label="Take these numbers" onSave={() => void take()} onClose={onClose}>
      {takes.map((kind) => <HrTextField key={kind} label={NUMBER_LABELS[kind]} keyboardType="decimal-pad" {...form.field(kind)} />)}
    </HrFormSheet>
  );
}

const styles = StyleSheet.create({ said: { gap: spacing.xs } });
