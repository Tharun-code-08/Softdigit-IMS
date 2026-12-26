import { useEffect, useRef, useState } from 'react';
import { NUMBER_KINDS, useSaveNumbers, type InputPerson, type NumberKind, type NumberSaved, type NumberStep, type PayInput, type PayInputs } from '@/hooks/use-pay-inputs';
import { showActionSuccess } from '@/lib/action-feedback';
import { hasPermission } from '@/lib/permissions';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { activeSupportSessionId } from '@/lib/support-session';
import { useAuthStore } from '@/store/authStore';
import { stampText } from '../../attendance/clock';
import { formatMonth } from '../../data/dates';
import { changedMeanwhile } from '../../job/job-text';
import { useOpenedRecord } from '../../job/opened-record';
import { saveProblem } from '../../roster/save-problem';
import { Banner, Button, Note } from '../../ui/basics';
import { CancelButton, Drawer } from '../../ui/dialogs';
import { TextArea, TextField } from '../../ui/fields';
import { rupees } from '../payroll-format';
import { AmountDialog, HoldDialog, TakeOutDialog } from './AmountDialogs';
import { ClosedDaysPart, MaternityPart } from './ClosedDaysPart';
import { helpText, moneyName, moneyText, NUMBER_LABELS, numberText } from './input-text';
import { isUnanswered } from './unanswered';

type DrawerProps = {
  month: string;
  /** Everybody on the page, in its order: "Save and next" goes on with the one after this. */
  people: InputPerson[];
  openId: string;
  /** The run is past the draft, so nothing is typed for its month any more. */
  isClosed?: boolean;
  /** Reads them again from the server. */
  read: () => Promise<{ data?: PayInputs | null; error?: unknown }>;
  onOpen: (employeeId: string) => void;
  onClose: () => void;
};

/** What is typed for one person and one month. */
export function InputsDrawer({ people: all, openId, isClosed = false, ...props }: DrawerProps) {
  const at = all.findIndex(({ employee }) => employee.id === openId);
  // Somebody can leave the list while the window is open. It stays then, with what a refusal says.
  const [kept, setKept] = useState<InputPerson>();
  if (at >= 0 && all[at] !== kept) setKept(all[at]);
  const person = all[at] ?? (kept?.employee.id === openId ? { ...kept, inputs: [] } : undefined);
  if (!person) return null;
  const next = isClosed || at < 0 ? undefined : all.slice(at + 1).find(({ mayType, takes }) => mayType && takes.length > 0);
  return <PersonDrawer {...props} isClosed={isClosed} person={isClosed ? { ...person, mayType: false } : person} nextId={next?.employee.id} />;
}

const inputOf = ({ inputs }: InputPerson, kind: NumberKind) => inputs.find((input) => input.kind === kind);
const numberOf = (person: InputPerson, kind: NumberKind) => inputOf(person, kind)?.number ?? '';
/** Of two numbers as texts, '' for none. */
const isSame = (a: string, b: string) => (a && b ? Number(a) === Number(b) : a === b);
/** The record after some of its numbers were saved. */
const withSaved = (person: InputPerson, saved: NumberSaved[]): InputPerson =>
  ({ ...person, inputs: [...person.inputs.filter(({ kind }) => !saved.some((one) => one.kind === kind)), ...saved.flatMap(({ input }) => input ?? [])] });
/** As the server takes it. */
const A_NUMBER = /^\d{1,6}(\.\d{1,2})?$/;

function PersonDrawer({ month, person, nextId, isClosed, read, onOpen, onClose }: Omit<DrawerProps, 'people' | 'openId'> & { person: InputPerson; nextId?: string }) {
  const { employee, mayType, employedDays, takes } = person;
  const save = useSaveNumbers();
  // The numbers are those that the window was opened with, so nobody writes over what somebody else has typed since.
  const readNow = async () => {
    const { data, error } = await read();
    return { data: data?.people.find(({ employee: { id } }) => id === employee.id), error };
  };
  const { record, errors, show, clear, refused, restart, banner } = useOpenedRecord(person, [], readNow, 'This was not saved. Reload to see what is stored.');
  const [typed, setTyped] = useState<Partial<Record<NumberKind, string>>>({});
  const [reason, setReason] = useState('');
  /** The reason that came along from the person before. */
  const [cameWith, setCameWith] = useState('');
  /** The numbers of the last save that were saved before it was refused. */
  const [savedBefore, setSavedBefore] = useState<NumberKind[]>([]);
  const [isReading, setReading] = useState(false);
  const [asking, setAsking] = useState<PayInput | 'ADD' | 'HOLD' | null>(null);
  const keys = useRef(new Map<NumberKind, RequestKey>());
  const goesOn = useRef(false);
  /** An answer was lost, and what is stored could not be read since. */
  const isUnsure = useRef(false);
  const hasSaved = useRef(false);
  const fields = useFocusOnNext(employee.id);
  // The next person begins without numbers. The reason stays.
  if (record.employee.id !== employee.id) {
    restart(person);
    setTyped({});
    setCameWith(reason);
    setSavedBefore([]);
  }

  // With the days from attendance other numbers that were typed are only taken out.
  const kinds = NUMBER_KINDS.filter((kind) => takes.includes(kind) || (!person.closed && inputOf(record, kind)));
  const valueOf = (kind: NumberKind, of = record) => typed[kind] ?? numberOf(of, kind);
  const isBusy = save.isPending || isReading;

  /** The same content again goes with the same key, so that it is saved once. */
  function stepFor(kind: NumberKind, of: InputPerson): NumberStep {
    const [number, was] = [valueOf(kind, of).trim(), inputOf(of, kind)];
    if (!number && was) return { kind, takeOut: was.id };
    const add = { employeeId: employee.id, month, kind, number, replaces: was?.id ?? null, reason: reason.trim() };
    const key = requestKeyFor(keys.current.get(kind) ?? null, add);
    keys.current.set(kind, key);
    return { kind, add: { ...add, key: key.key } };
  }

  async function readStored(): Promise<InputPerson | undefined> {
    setReading(true);
    const { data, error } = await readNow();
    setReading(false);
    isUnsure.current = !data || !!error;
    return isUnsure.current ? undefined : data;
  }

  async function submit() {
    setSavedBefore([]);
    let of = record;
    if (isUnsure.current) {
      const stored = await readStored();
      if (!stored) return show({ fields: {}, window: 'No answer came, so nobody can say what is stored. Check the connection, then save again.' });
      restart(stored);
      const isKnown = NUMBER_KINDS.every((kind) => [numberOf(record, kind), valueOf(kind).trim()].some((number) => isSame(numberOf(stored, kind), number)));
      if (!isKnown) return show({ fields: {}, window: 'The numbers were read again, and one is different now. Look at them, then save again.' });
      of = stored;
    }
    const isChanged = (kind: NumberKind) => !isSame(valueOf(kind, of).trim(), numberOf(of, kind));
    const changed = kinds.filter(isChanged);
    const added = changed.filter((kind) => valueOf(kind, of).trim());
    const wrong: Record<string, string> = Object.fromEntries(added.filter((kind) => !A_NUMBER.test(valueOf(kind, of).trim())).map((kind) => [kind, 'Type a number with at most two decimals, such as 1.5.']));
    if (added.length > 0 && !reason.trim()) wrong.reason = 'Write why.';
    // To the next person the reason goes along, so nothing is lost there.
    const goesToNext = goesOn.current && nextId;
    if (!changed.length && !goesToNext && !hasSaved.current && reason.trim() && reason !== cameWith) wrong.reason = 'Change a number first. The reason is saved with it.';
    show({ fields: wrong, window: '' });
    if (Object.keys(wrong).length > 0) return;

    if (changed.length > 0) {
      const { saved, refused: refusal } = await save.mutateAsync(changed.map((kind) => stepFor(kind, of)));
      // A key that has done its work must not come back, or typing the same again later would save nothing.
      for (const { kind } of saved) keys.current.delete(kind);
      if (saved.length > 0) hasSaved.current = true;
      if (refusal && !(await isStoredAfterAll(refusal, saved, withSaved(of, saved), changed))) return;
      showActionSuccess({ message: `Saved for ${employee.name}` });
    }
    keys.current.clear();
    hasSaved.current = false;
    if (goesToNext) onOpen(nextId);
    else onClose();
  }

  /** What to do after a refusal. True: only the answer was lost, and everything is stored. */
  async function isStoredAfterAll({ kind, error }: { kind: NumberKind; error: unknown }, saved: NumberSaved[], known: InputPerson, sent: NumberKind[]): Promise<boolean> {
    const before = saved.map((one) => one.kind);
    const stored = isUnanswered(error) ? await readStored() : undefined;
    if (stored && isSame(numberOf(stored, kind), valueOf(kind).trim())) {
      keys.current.delete(kind);
      hasSaved.current = true;
      if (sent.at(-1) === kind) return true;
      restart(stored);
      setSavedBefore([...before, kind]);
      show({ fields: {}, window: 'No answer came for one number, so the ones after it were not sent. Save again.' });
      return false;
    }
    restart(stored ?? known);
    setSavedBefore(before);
    showRefusal(kind, error);
    return false;
  }

  function showRefusal(kind: NumberKind, error: unknown) {
    if (changedMeanwhile(error)) return refused(error);
    const { fields: { reason: ofReason, ...ofNumber }, window } = saveProblem(error, ['kind', 'number', 'reason']);
    const [text] = Object.values(ofNumber);
    show({ fields: { ...(ofReason && { reason: ofReason }), ...(text && { [kind]: text }) }, window });
  }

  /** What is stored is not what stands in the field. */
  const isStoredElse = (kind: NumberKind) => !!inputOf(record, kind) && !isSame(valueOf(kind).trim(), numberOf(record, kind));
  const hasNoField = ({ kind, number }: PayInput) => !!person.closed && number !== null && !takes.includes(kind as NumberKind);
  /** While days are open nobody knows yet whether these two are for days before attendance began. */
  const isGone = (input: PayInput) => hasNoField(input) && !(person.closed?.openDays && (input.kind === 'HOURS' || input.kind === 'UNPAID_DAYS'));
  const listed = person.inputs.filter((input) => !mayType || input.number === null || hasNoField(input));
  const isHere = employedDays > 0;
  const hasFields = mayType && kinds.length > 0;
  return (
    <>
      <Drawer
        title={employee.name}
        subtitle={`${employee.employeeCode}, ${formatMonth(month)}`}
        busy={isBusy}
        onClose={onClose}
        onSubmit={hasFields ? () => void submit() : undefined}
        footer={(
          <>
            {/* Three do not fit into one line. The cross above closes too. */}
            {!(hasFields && nextId) && <CancelButton busy={isBusy} onClick={onClose}>Close</CancelButton>}
            {/* Enter in a field presses the first of the two. */}
            {hasFields && <Button type="submit" busy={isBusy && 'Saving'} onClick={() => { goesOn.current = false; }}>Save</Button>}
            {hasFields && nextId && <Button type="submit" look="secondary" disabled={isBusy} onClick={() => { goesOn.current = true; }}>Save and next</Button>}
          </>
        )}
      >
        {!isHere && <Banner tone="warning" title={`${employee.name} is not in the payroll of ${formatMonth(month)}`} message={listed.length + kinds.length > 0 && 'What is typed here has to be taken out.'} />}
        {!mayType && <WhyNot isClosed={isClosed} />}
        <ClosedDaysPart month={month} person={person} />
        <MaternityPart key={employee.id} person={person} />
        {listed.some(isGone) && <Banner tone="warning" title="Days or hours are typed for this month" message="The days come from attendance now, so they have to be taken out." />}
        {hasFields && (
          <div ref={fields} className="flex flex-col gap-4">
            {kinds.map((kind) => (
              <TextField
                key={kind}
                label={NUMBER_LABELS[kind]}
                inputMode="decimal"
                autoComplete="off"
                helper={`${isStoredElse(kind) ? `Now ${numberOf(record, kind)}. ` : ''}${helpText(kind, person, month)}`}
                value={valueOf(kind)}
                onChange={(number) => { setTyped((now) => ({ ...now, [kind]: number })); clear(); }}
                error={errors[kind]}
              />
            ))}
            <TextArea label="Reason" helper="For everything that you change above. Everybody who sees pay can read it." maxLength={500} value={reason} onChange={(text) => { setReason(text); clear(); }} error={errors.reason} />
          </div>
        )}
        {savedBefore.length > 0 && <Banner tone="info" title={`Saved before that: ${savedBefore.map((kind) => NUMBER_LABELS[kind]).join(', ')}.`} />}
        {banner}
        <TypedList inputs={listed} mayType={mayType} onTakeOut={setAsking} />
        {mayType && isHere && <Button look="secondary" icon="plus" className="self-start" onClick={() => setAsking('ADD')}>Add an earning or a deduction</Button>}
        {mayType && isHere && !person.inputs.some(({ kind }) => kind === 'HOLD') && <Button look="secondary" className="self-start" onClick={() => setAsking('HOLD')}>Hold the salary</Button>}
      </Drawer>
      {/* Beside the drawer and not in it: a form inside another one would send both. */}
      {asking === 'ADD' && <AmountDialog employee={employee} month={month} missedPf={person.missedPf} onClose={() => setAsking(null)} />}
      {asking === 'HOLD' && <HoldDialog employee={employee} month={month} onClose={() => setAsking(null)} />}
      {asking && asking !== 'ADD' && asking !== 'HOLD' && <TakeOutDialog input={asking} employee={employee} month={month} onClose={() => setAsking(null)} />}
    </>
  );
}

/** The keyboard goes on with the first field of the next person. */
function useFocusOnNext(employeeId: string) {
  const fields = useRef<HTMLDivElement>(null);
  const shown = useRef(employeeId);
  useEffect(() => {
    if (shown.current === employeeId) return;
    shown.current = employeeId;
    fields.current?.querySelector('input')?.focus();
  }, [employeeId]);
  return fields;
}

/** For whoever changes pay elsewhere, and not here. */
function WhyNot({ isClosed }: { isClosed?: boolean }) {
  const canManage = useAuthStore((s) => hasPermission(s.user, 'payroll:manage'));
  if (isClosed) return <Note icon="lock">The run is no longer a draft, so nothing can be typed for it.</Note>;
  if (activeSupportSessionId()) return <Note icon="lock">You can look at this, but not change it.</Note>;
  return canManage ? <Note icon="lock">The Owner types this.</Note> : null;
}

function TypedList({ inputs, mayType, onTakeOut }: { inputs: PayInput[]; mayType: boolean; onTakeOut: (input: PayInput) => void }) {
  if (!inputs.length) return mayType ? null : <p className="hr-sub text-hr-muted">Nothing is typed for this month.</p>;
  return (
    <section>
      <h3 className="hr-headline mb-3">{mayType && inputs.every(({ number }) => number === null) ? 'Earnings, deductions and arrears' : 'Typed for this month'}</h3>
      <ul className="rounded-hr-control border border-hr-line">
        {inputs.map((input) => {
          const { id, kind, amount, number, reason, by, at } = input;
          return (
            <li key={id} className="flex items-start gap-3 border-t border-hr-pressed px-4 py-3 first:border-t-0">
              <div className="min-w-0 flex-1">
                <p className="hr-body-medium break-words">{number === null ? moneyName(input) : numberText(kind as NumberKind, number)}</p>
                {number === null && <p className="hr-foot text-hr-muted">{moneyText(input)}</p>}
                {reason && <p className="hr-foot wrap-anywhere">{reason}</p>}
                <p className="hr-foot text-hr-muted">{by}, {stampText(at)}</p>
              </div>
              {amount !== null && <span className="hr-body-medium shrink-0">{rupees(amount)}</span>}
              {mayType && <Button look="tertiary" size="small" aria-label={`Take out ${moneyName(input)}`} onClick={() => onTakeOut(input)}>Take out</Button>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
