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
import { AmountDialog, TakeOutDialog } from './AmountDialogs';
import { amountName, helpText, kindText, NUMBER_LABELS, numberText } from './input-text';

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
  const people = isClosed ? all.map((person) => ({ ...person, mayType: false })) : all;
  const at = people.findIndex(({ employee }) => employee.id === openId);
  if (at < 0) return null;
  const next = people.slice(at + 1).find(({ mayType, takes }) => mayType && takes.length > 0);
  return <PersonDrawer {...props} isClosed={isClosed} person={people[at]} nextId={next?.employee.id} />;
}

const inputOf = ({ inputs }: InputPerson, kind: NumberKind) => inputs.find((input) => input.kind === kind);
/** The record after some of its numbers were saved. */
const withSaved = (person: InputPerson, saved: NumberSaved[]): InputPerson =>
  ({ ...person, inputs: [...person.inputs.filter(({ kind }) => !saved.some((one) => one.kind === kind)), ...saved.flatMap(({ input }) => input ?? [])] });
/** As the server takes it. */
const A_NUMBER = /^\d{1,6}(\.\d{1,2})?$/;

function PersonDrawer({ month, person, nextId, isClosed, read, onOpen, onClose }: Omit<DrawerProps, 'people' | 'openId'> & { person: InputPerson; nextId?: string }) {
  const { employee, mayType, employedDays, takes } = person;
  const save = useSaveNumbers();
  // The numbers are those that the window was opened with, so nobody writes over what somebody else has typed since.
  const { record, errors, show, clear, refused, restart, banner } = useOpenedRecord(person, [], async () => {
    const { data, error } = await read();
    return { data: data?.people.find(({ employee: { id } }) => id === employee.id), error };
  });
  const [typed, setTyped] = useState<Partial<Record<NumberKind, string>>>({});
  const [reason, setReason] = useState('');
  const [asking, setAsking] = useState<PayInput | 'ADD' | null>(null);
  const keys = useRef(new Map<NumberKind, RequestKey>());
  const goesOn = useRef(false);
  const fields = useFocusOnNext(employee.id);
  // The next person begins without numbers. The reason stays.
  if (record.employee.id !== employee.id) {
    restart(person);
    setTyped({});
  }

  const kinds = NUMBER_KINDS.filter((kind) => takes.includes(kind) || inputOf(record, kind));
  const valueOf = (kind: NumberKind) => typed[kind] ?? inputOf(record, kind)?.number ?? '';

  /** The same content again goes with the same key, so that it is saved once. */
  function stepFor(kind: NumberKind): NumberStep {
    const [number, was] = [valueOf(kind).trim(), inputOf(record, kind)];
    if (!number && was) return { kind, takeOut: was.id };
    const add = { employeeId: employee.id, month, kind, number, replaces: was?.id ?? null, reason: reason.trim() };
    const key = requestKeyFor(keys.current.get(kind) ?? null, add);
    keys.current.set(kind, key);
    return { kind, add: { ...add, key: key.key } };
  }

  async function submit() {
    const changed = kinds.filter((kind) => {
      const [number, was] = [valueOf(kind).trim(), inputOf(record, kind)?.number];
      return number && was ? Number(number) !== Number(was) : number !== (was ?? '');
    });
    const added = changed.filter((kind) => valueOf(kind).trim());
    const wrong: Record<string, string> = Object.fromEntries(added.filter((kind) => !A_NUMBER.test(valueOf(kind).trim())).map((kind) => [kind, 'Type a number with at most two decimals, such as 1.5.']));
    if (added.length > 0 && !reason.trim()) wrong.reason = 'Write why.';
    show({ fields: wrong, window: '' });
    if (Object.keys(wrong).length > 0) return;

    if (changed.length > 0) {
      const { saved, refused: refusal } = await save.mutateAsync(changed.map(stepFor));
      // A key that has done its work must not come back, or typing the same again later would save nothing.
      for (const { kind } of saved) keys.current.delete(kind);
      if (refusal) {
        restart(withSaved(record, saved));
        showRefusal(refusal.kind, refusal.error);
        return;
      }
      showActionSuccess({ message: `Saved for ${employee.name}` });
    }
    keys.current.clear();
    if (goesOn.current && nextId) onOpen(nextId);
    else onClose();
  }

  function showRefusal(kind: NumberKind, error: unknown) {
    if (changedMeanwhile(error)) return refused(error);
    const { fields: { reason: ofReason, ...ofNumber }, window } = saveProblem(error, ['kind', 'number', 'reason']);
    const [text] = Object.values(ofNumber);
    show({ fields: { ...(ofReason && { reason: ofReason }), ...(text && { [kind]: text }) }, window });
  }

  const listed = person.inputs.filter(({ amount }) => !mayType || amount !== null);
  const isHere = employedDays > 0;
  const hasFields = mayType && kinds.length > 0;
  return (
    <>
      <Drawer
        title={employee.name}
        subtitle={`${employee.employeeCode}, ${formatMonth(month)}`}
        busy={save.isPending}
        onClose={onClose}
        onSubmit={hasFields ? () => void submit() : undefined}
        footer={(
          <>
            {/* Three do not fit into one line. The cross above closes too. */}
            {!(hasFields && nextId) && <CancelButton busy={save.isPending} onClick={onClose}>Close</CancelButton>}
            {/* Enter in a field presses the first of the two. */}
            {hasFields && <Button type="submit" busy={save.isPending && 'Saving'} onClick={() => { goesOn.current = false; }}>Save</Button>}
            {hasFields && nextId && <Button type="submit" look="secondary" disabled={save.isPending} onClick={() => { goesOn.current = true; }}>Save and next</Button>}
          </>
        )}
      >
        {!isHere && <Banner tone="warning" title={`${employee.name} is not in the payroll of ${formatMonth(month)}`} message="What is typed here has to be taken out." />}
        {!mayType && <WhyNot isClosed={isClosed} />}
        {hasFields && (
          <div ref={fields} className="flex flex-col gap-4">
            {kinds.map((kind) => (
              <TextField
                key={kind}
                label={NUMBER_LABELS[kind]}
                inputMode="decimal"
                autoComplete="off"
                helper={helpText(kind, person, month)}
                value={valueOf(kind)}
                onChange={(number) => { setTyped((now) => ({ ...now, [kind]: number })); clear(); }}
                error={errors[kind]}
              />
            ))}
            <TextArea label="Reason" helper="For everything that you change above. Everybody who sees pay can read it." maxLength={500} value={reason} onChange={(text) => { setReason(text); clear(); }} error={errors.reason} />
          </div>
        )}
        {banner}
        <TypedList inputs={listed} mayType={mayType} onTakeOut={setAsking} />
        {mayType && isHere && <Button look="secondary" icon="plus" className="self-start" onClick={() => setAsking('ADD')}>Add an earning or a deduction</Button>}
      </Drawer>
      {/* Beside the drawer and not in it: a form inside another one would send both. */}
      {asking === 'ADD' && <AmountDialog employee={employee} month={month} onClose={() => setAsking(null)} />}
      {asking && asking !== 'ADD' && <TakeOutDialog input={asking} employee={employee} month={month} onClose={() => setAsking(null)} />}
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
      <h3 className="hr-headline mb-3">{mayType ? 'Earnings, deductions and arrears' : 'Typed for this month'}</h3>
      <ul className="rounded-hr-control border border-hr-line">
        {inputs.map((input) => {
          const { id, kind, amount, number, reason, by, at } = input;
          return (
            <li key={id} className="flex items-start gap-3 border-t border-hr-pressed px-4 py-3 first:border-t-0">
              <div className="min-w-0 flex-1">
                <p className="hr-body-medium break-words">{number === null ? amountName(input) : numberText(kind as NumberKind, number)}</p>
                {number === null && <p className="hr-foot text-hr-muted">{kindText(kind)}</p>}
                <p className="hr-foot wrap-anywhere">{reason}</p>
                <p className="hr-foot text-hr-muted">{by}, {stampText(at)}</p>
              </div>
              {amount !== null && <span className="hr-body-medium shrink-0">{rupees(amount)}</span>}
              {mayType && <Button look="tertiary" size="small" aria-label={`Take out ${amountName(input)}`} onClick={() => onTakeOut(input)}>Take out</Button>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
