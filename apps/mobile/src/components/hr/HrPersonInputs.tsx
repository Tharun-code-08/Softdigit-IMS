import { useRef, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HrReasonField, HrTextField } from '@/components/hr/HrFields';
import { HrFormArea } from '@/components/hr/HrForm';
import { HrClosedDays, HrTypedInputs } from '@/components/hr/HrInputParts';
import { HrAmountSheet, HrHoldSheet, HrMaternitySheet, HrTakeOutInputSheet } from '@/components/hr/HrInputSheets';
import { HrButtons, HrLocked, HrNotUpToDate, HrSection, HrText } from '@/components/hr/HrParts';
import { HrPayScroll } from '@/components/hr/HrPayScroll';
import { HrRunInputsCard } from '@/components/hr/HrRunInputsCard';
import { HrRunNotices, HrStepNotice } from '@/components/hr/HrRunParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import { Button, EmptyState } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrSender, type HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { useRunInputs, useSaveInTurn } from '@/hooks/use-hr-pay-inputs';
import { usePayRights } from '@/hooks/use-hr-payroll';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { getApiErrorMessage } from '@/lib/api-error';
import { stampText } from '@/lib/hr/clock';
import { formatMonth } from '@/lib/hr/dates';
import { PAYROLL_CHANGES } from '@/lib/hr/hr-keys';
import { inputsPage } from '@/lib/hr/hr-pages';
import { helpText, MATERNITY_HELP, MATERNITY_PAYERS, maternityText, mayTypeNow, NUMBER_LABELS, type InputRun } from '@/lib/hr/input-text';
import { NUMBER_KINDS, type InputPerson, type NumberKind, type PayInput, type PayInputs } from '@/lib/hr/input-types';
import { typedFor } from '@/lib/hr/leave-pay-form';
import { fieldsOf, isStoredElse, listedInputs, nextToType, numbersForm, numbersPlan, personIn, personNotices, whyNotType, type NumbersForm } from '@/lib/hr/number-form';
import { isOtherRun, titleOfRun } from '@/lib/hr/payroll-format';
import type { PersonRef } from '@/lib/hr/people';
import type { FullRun } from '@/lib/hr/run-types';
import { storedIn, valueIn } from '@/lib/hr/save-in-turn';
import { colors, spacing, typography } from '@/theme';

type Props = {
  run: FullRun;
  /** In the address. */
  employeeId: string;
  /** The month, of a leaver or an extra run that pays several. */
  of: string | undefined;
  /** What was searched for in the list: "Save and next" goes on in its order. */
  search: string;
  isInFront: boolean;
  onNext: (employeeId: string) => void;
};
/** What came along from the person before. */
type Came = { reason: string; isNext: boolean };

/**
 * What is typed for one person and one month of a run. The website's payroll/month/InputsDrawer. Of a leaver or an extra run also what is typed for the run
 * itself, which the website has behind that window: a link about it opens this page, also where the run pays no open month.
 */
export function HrPersonInputs({ run, employeeId, of, search, isInFront, onNext }: Props) {
  const { own, month, shown, read } = useRunInputs(run, of, isInFront);
  const { changes } = usePayRights();
  const sender = useHrSender(PAYROLL_CHANGES);
  const screenOpen = useScreenOpen();
  // Nothing goes by it. But the page is drawn again when a window of the card closes, and looks at the keyboard then.
  const [, setWindow] = useState(false);
  const [came, setCame] = useState<Came>({ reason: '', isNext: false });
  /** What stopped the last save, for when the person is not there any more after it, or nothing can be typed for them. */
  const [said, setSaid] = useState('');

  const failed = own.data === undefined ? own : shown;
  if (own.data === undefined || shown.data === undefined) return failed.isError ? <ErrorState message={getApiErrorMessage(failed.error, 'Could not load what is typed for this month.')} onRetry={() => void failed.refetch()} /> : <DetailSkeleton />;
  const openList = () => router.replace(inputsPage(run, { of }));
  const person = month === null ? undefined : personIn(shown.data, employeeId);
  const typedHere = typedFor(own.data?.run?.people, employeeId);
  const inRun = typedHere && personIn(own.data, employeeId);
  const ofRun = typedHere && inRun ? <HrRunInputsCard run={run} typed={typedHere} employee={inRun.employee} mayType={changes && inRun.mayType && run.status === 'DRAFT'} isFresh={own.isFresh} sender={sender} read={read} onWindow={setWindow} /> : null;
  if (!person || month === null) {
    if (ofRun && inRun) {
      return (
        <>
          <HrStepNotice text={said} onClose={() => setSaid('')} />
          <HrNotUpToDate query={own} />
          <HrPayScroll>
            <Head run={run} employee={inRun.employee} month={null} />
            {changes && !inRun.mayType ? <HrLocked>The Owner types this.</HrLocked> : null}
            {ofRun}
            <HrText tone="muted">This run pays no open month of this person, so nothing is typed for a month here.</HrText>
          </HrPayScroll>
        </>
      );
    }
    return (
      <>
        <HrStepNotice text={said} onClose={() => setSaid('')} />
        <EmptyState icon="people-outline" title="There is nothing to show here" message="Nothing can be typed for this person and month in this run." actionLabel="Open the list" onAction={openList} />
      </>
    );
  }
  const nextId = nextToType(shown.data?.people ?? [], employeeId, { search, isClosed: run.status !== 'DRAFT' });
  return (
    <>
      {/* Without fields the form has no place for it. */}
      {mayTypeNow(person, run.status !== 'DRAFT') === 'NOTHING' ? <HrStepNotice text={said} onClose={() => setSaid('')} /> : null}
      <HrNotUpToDate query={shown} />
      {/* Without it nothing can be typed for the run itself, and its month is another answer. */}
      {ofRun && own !== shown ? <HrNotUpToDate query={own} /> : null}
      <Inputs
        key={`${employeeId} ${month}`}
        run={run}
        month={month}
        person={person}
        ofRun={ofRun}
        isFresh={shown.isFresh}
        came={came}
        sender={sender}
        read={read}
        onSaid={setSaid}
        onDone={() => (router.canGoBack() ? router.back() : openList())}
        onNext={nextId ? (reason) => {
          // The address is that of the page in front.
          if (!screenOpen()) return;
          setSaid('');
          setCame({ reason, isNext: true });
          onNext(nextId);
        } : undefined}
      />
    </>
  );
}

/** Whom the page is about. `month`: null for what counts in the run alone. */
function Head({ run, employee: { name, employeeCode }, month }: { run: FullRun; employee: PersonRef; month: string | null }) {
  return (
    <View style={styles.head}>
      <Text style={styles.name} accessibilityRole="header">{name}</Text>
      <HrText tone="muted">{month ? `${employeeCode}, ${formatMonth(month)}` : employeeCode}</HrText>
      {isOtherRun(run) || run.ownerOnly ? <HrText tone="muted">{titleOfRun(run)}</HrText> : null}
    </View>
  );
}

type Asking = { window: 'amount' | 'HOLD' | 'LEAVE_OUT' } | { window: 'take-out'; input: PayInput } | { window: 'maternity'; paidBy: 'COMPANY' | 'ESI'; version: number };
type InputsProps = {
  run: FullRun;
  month: string;
  /** As the newest list has them. The fields go by what stood there when it was read for them. */
  person: InputPerson;
  /** What is typed for a leaver or an extra run itself, over the month. Null: the run is a monthly one. */
  ofRun: ReactNode;
  /** It is the newest list. Numbers can be saved without it, as each names the one that it replaces. */
  isFresh: boolean;
  came: Came;
  sender: HrSender;
  read: (month: string) => Promise<PayInputs | null>;
  onSaid: (text: string) => void;
  onDone: () => void;
  /** Left out: nobody comes after this one. */
  onNext?: (reason: string) => void;
};

function Inputs({ run, month, person, ofRun, isFresh, came, sender, read, onSaid, onDone, onNext }: InputsProps) {
  const { employee, closed, state, takes, employedDays, inputs, maternity } = person;
  const { holds } = useHrRights();
  const { changes, readOnly } = usePayRights();
  const form = useHrForm<NumbersForm>({ start: numbersForm(storedIn(inputs, NUMBER_KINDS), came.reason), isTakenOnce: true });
  const { values, problem: { fields: errors } } = form;
  const goesOn = useRef(false);
  /** Its window stays also when nothing can be typed any more: it may be saying why what was typed in it was refused. */
  const [asking, setAsking] = useState<Asking | null>(null);

  const about: InputRun = { type: run.type ?? 'MONTHLY', isOwn: run.ownerOnly === true, isClosed: run.status !== 'DRAFT' };
  const may = changes ? mayTypeNow(person, about.isClosed) : 'NOTHING';
  const mayType = may !== 'NOTHING';
  /** Money that was typed for a month that is paid cannot change any more. */
  const mayTypeMoney = may === 'ALL';
  const leftOut = inputs.find(({ kind }) => kind === 'LEAVE_OUT');
  // Only the monthly run of an open month can leave somebody out.
  const mayLeaveOut = mayTypeMoney && state === 'OPEN' && !isOtherRun(run);
  const fields = mayType ? fieldsOf(person, values.stored) : [];
  const listed = listedInputs(person, mayType);
  const isHere = employedDays > 0;
  const isBusy = sender.isBusy(employee.id);
  const isBlocked = isBusy || !isFresh;

  const { save, savedBefore } = useSaveInTurn<NumberKind, NumbersForm>({
    form,
    sender,
    about: employee.id,
    kinds: NUMBER_KINDS,
    formOf: (stored) => numbersForm(stored, came.reason),
    planOf: (now, hasSaved) => numbersPlan(now, { employeeId: employee.id, month, fields: fieldsOf({ takes, closed }, now.stored), needsNumber: !goesOn.current && !hasSaved && now.reason !== came.reason }),
    read: async () => {
      const found = personIn(await read(month), employee.id);
      return found ? storedIn(found.inputs, NUMBER_KINDS) : null;
    },
    onProblem: onSaid,
  });
  async function submit(isOn: boolean) {
    goesOn.current = isOn;
    onSaid('');
    const end = await save();
    if (!end) return;
    if (end === 'SAVED') showToast(`Saved for ${employee.name}`);
    if (isOn && onNext) onNext(values.reason);
    else form.leave(onDone);
  }

  const whyNot = mayType ? null : whyNotType(person, { isClosed: about.isClosed, readOnly, canManage: holds('payroll:manage') });
  const shared = { employee, month, sender, onClose: () => setAsking(null) };
  return (
    <>
      <HrFormArea
        form={form}
        buttons={fields.length > 0 ? (
          <>
            {onNext ? <Button label="Save and next" variant="secondary" size="sm" disabled={isBusy || form.sending} onPress={() => void submit(true)} /> : null}
            <Button label="Save" size="sm" loading={form.sending} disabled={isBusy} onPress={() => void submit(false)} />
          </>
        ) : undefined}
      >
        <Head run={run} employee={employee} month={month} />
        {ofRun}
        {ofRun ? <HrText tone="strong">{`Below is what is typed for ${formatMonth(month)}, and not for this run alone.`}</HrText> : null}
        {whyNot ? <HrLocked>{whyNot}</HrLocked> : null}
        <HrRunNotices notices={personNotices(person, month, about, { may, hasTyped: listed.length + fields.length > 0 })} />
        {leftOut ? (
          <HrSection title={`Left out of the ${isOtherRun(run) ? 'monthly ' : ''}run of ${formatMonth(month)}`}>
            <HrText>{`${leftOut.reason ? `Reason: ${leftOut.reason}. ` : ''}By ${leftOut.by}, ${stampText(leftOut.at)}.`}</HrText>
            <HrText tone="muted">{isOtherRun(run) ? 'That does not count for this run.' : 'What is typed here counts when the month is paid.'}</HrText>
            {mayLeaveOut ? <Button label="Take back" variant="secondary" size="sm" fullWidth={false} disabled={isBlocked} onPress={() => setAsking({ window: 'take-out', input: leftOut })} /> : null}
          </HrSection>
        ) : null}
        {closed ? <HrClosedDays month={month} closed={closed} /> : null}
        {maternity ? (
          <HrSection title="Maternity leave">
            <HrText>{`${maternityText(maternity.paidBy)} ${MATERNITY_HELP}`}</HrText>
            {changes && person.mayType ? (
              <HrButtons>
                {MATERNITY_PAYERS.filter(({ value }) => value !== maternity.paidBy).map(({ value, label }) => (
                  <Button key={value} label={label} variant="secondary" size="sm" fullWidth={false} disabled={isBlocked} onPress={() => setAsking({ window: 'maternity', paidBy: value, version: maternity.version })} />
                ))}
              </HrButtons>
            ) : null}
          </HrSection>
        ) : null}
        {fields.length > 0 ? (
          <View>
            {fields.map((kind, at) => (
              <HrTextField
                key={kind}
                label={NUMBER_LABELS[kind]}
                keyboardType="decimal-pad"
                // For the next person somebody goes on typing.
                autoFocus={came.isNext && at === 0}
                hint={`${isStoredElse(kind, values) ? `Now ${valueIn(values.stored[kind])}. ` : ''}${helpText(kind, person, month)}`}
                {...form.field(kind)}
              />
            ))}
            <HrReasonField hint="For everything that you change above. Everybody who sees pay can read it." value={values.reason} onChange={(reason) => form.set({ reason })} error={errors.reason} />
          </View>
        ) : null}
        {savedBefore.length > 0 ? <HrSheetText tone="info">{`Saved before that: ${savedBefore.map((kind) => NUMBER_LABELS[kind]).join(', ')}.`}</HrSheetText> : null}
        {listed.length > 0 ? (
          <HrSection title={mayType && listed.every(({ number }) => number === null) ? 'Earnings, deductions and arrears' : 'Typed for this month'}>
            <HrTypedInputs inputs={listed} name={employee.name} isBlocked={isBlocked} onTakeOut={mayTypeMoney ? (input) => setAsking({ window: 'take-out', input }) : undefined} />
          </HrSection>
        ) : mayType ? null : <HrText tone="muted">Nothing is typed for this month.</HrText>}
        {mayTypeMoney && isHere ? (
          <HrButtons>
            <Button label="Add an earning or a deduction" icon="add" variant="secondary" size="sm" fullWidth={false} disabled={isBlocked} onPress={() => setAsking({ window: 'amount' })} />
            {inputs.some(({ kind }) => kind === 'HOLD') ? null : <Button label="Hold the salary" variant="secondary" size="sm" fullWidth={false} disabled={isBlocked} onPress={() => setAsking({ window: 'HOLD' })} />}
            {mayLeaveOut && !leftOut ? <Button label="Leave out of this run" variant="secondary" size="sm" fullWidth={false} disabled={isBlocked} onPress={() => setAsking({ window: 'LEAVE_OUT' })} /> : null}
          </HrButtons>
        ) : null}
      </HrFormArea>
      {asking?.window === 'amount' ? <HrAmountSheet {...shared} missedPf={person.missedPf} /> : null}
      {asking?.window === 'HOLD' || asking?.window === 'LEAVE_OUT' ? <HrHoldSheet {...shared} what={asking.window === 'HOLD' ? 'HOLD' : 'LEAVE_OUT'} /> : null}
      {asking?.window === 'take-out' ? <HrTakeOutInputSheet {...shared} input={asking.input} /> : null}
      {asking?.window === 'maternity' ? <HrMaternitySheet {...shared} paidBy={asking.paidBy} version={asking.version} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  head: { gap: spacing.xs },
  name: { fontSize: typography.size.xl, fontWeight: '700', color: colors.text },
});
