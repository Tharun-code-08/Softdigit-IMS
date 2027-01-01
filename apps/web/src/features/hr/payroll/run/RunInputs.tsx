import { useRef, useState } from 'react';
import { useSaveRunNumbers, type InputPerson, type PayInput, type RunNumberKind, type RunTyped } from '@/hooks/use-pay-inputs';
import type { FullRun } from '@/hooks/use-payroll';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorCode } from '@/lib/api-error';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { monthsText } from '../../data/dates';
import { NO_PROBLEM, saveProblem } from '../../roster/save-problem';
import { Banner, Button, Card, CardTitle, DetailRow } from '../../ui/basics';
import { focusCard } from '../../ui/dialogs';
import { TextArea, TextField } from '../../ui/fields';
import { AmountDialog, TakeOutDialog } from '../month/AmountDialogs';
import { AN_AMOUNT, isMoneyKind, MONEY_CHOICES, moneyName, moneyText, WRONG_AMOUNT } from '../month/input-text';
import { monthOf, rupees } from '../payroll-format';
import { SetupWindow } from '../setup/setup-window';

type CardProps = { run: FullRun; typed: RunTyped; employee: InputPerson['employee']; /** Whether something can be typed for this person now. */ mayType: boolean; /** Whether `typed` is the newest (`isNewest`). */ isFresh: boolean };
type Asking = 'LEAVE' | 'ADD' | { takeOut: PayInput } | null;

const LEAVE_KINDS = ['LEAVE_DAYS', 'DAYS_WORKED', 'PAY_BEFORE', 'EARLIER_DAYS', 'EARLIER_PAY'] as const satisfies readonly RunNumberKind[];
const isPay = (kind: RunNumberKind) => kind === 'PAY_BEFORE' || kind === 'EARLIER_PAY';
/** What else is asked once days are left. Without a day worked in the months that count, the last month with work says what a day is worth. */
const furtherKinds = (worked: string, hasBefore: boolean): RunNumberKind[] => (
  worked.trim() !== '' && Number(worked) === 0 ? ['DAYS_WORKED', 'EARLIER_DAYS', 'EARLIER_PAY'] : ['DAYS_WORKED', ...(hasBefore ? ['PAY_BEFORE' as const] : [])]
);

const inputOf = (inputs: PayInput[], kind: RunNumberKind) => inputs.find((input) => input.kind === kind);

/** What is typed for one person and this run alone. For a leaver also the unused leave. */
export function RunInputsCard({ run, typed: { takes, inputs, leave }, employee, mayType, isFresh }: CardProps) {
  const [asking, setAsking] = useState<Asking>(null);
  const isLeaver = run.type === 'LEAVER';
  // A payment that was held stays held in the next approval, and stands here when the run comes back.
  const listed = inputs.filter(({ kind }) => isMoneyKind(kind) || kind === 'HOLD');
  const kinds = MONEY_CHOICES.map(({ value }) => value).filter((kind) => takes.includes(kind));
  const days = inputOf(inputs, 'LEAVE_DAYS')?.number ?? null;
  const shownOf = (kind: RunNumberKind) => { const input = inputOf(inputs, kind); return isPay(kind) ? input?.amount && rupees(input.amount) : input?.number; };
  const hasDays = days !== null && Number(days) > 0;
  const close = () => setAsking(null);
  const month = monthOf(run);
  return (
    <Card tabIndex={-1} aria-label={isLeaver ? 'Last pay' : `Typed for ${employee.name}`}>
      <CardTitle action={mayType && kinds.length > 0 && <Button look="secondary" size="small" disabled={!isFresh} aria-label={`Type an amount for ${employee.name}`} onClick={(event) => { focusCard(event.currentTarget); setAsking('ADD'); }}>Type an amount</Button>}>
        {isLeaver ? 'Last pay' : employee.name}
      </CardTitle>
      {leave && (
        <dl className="border-t border-hr-pressed">
          <DetailRow longLabel label="Unused days of earned leave">{days ?? (leave.isAsked === false ? 'Asked in an earlier leaver run' : 'Not typed yet')}</DetailRow>
          {hasDays && furtherKinds(shownOf('DAYS_WORKED') ?? '', !!leave.before).map((kind) => <DetailRow key={kind} longLabel label={labelOf(kind, leave)}>{shownOf(kind) ?? 'Not typed yet'}</DetailRow>)}
        </dl>
      )}
      {leave && mayType && <div className="border-t border-hr-pressed px-4 py-3"><Button look="secondary" size="small" onClick={(event) => { focusCard(event.currentTarget); setAsking('LEAVE'); }}>{days === null ? 'Type the unused leave' : 'Change the unused leave'}</Button></div>}
      {listed.map((input) => (
        <div key={input.id} className="flex items-start gap-3 border-t border-hr-pressed px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="hr-body-medium break-words">{moneyName(input)}</p>
            {(input.component || input.kind === 'HOLD') && <p className="hr-foot text-hr-muted">{moneyText(input)}</p>}
            {input.reason && <p className="hr-foot wrap-anywhere">{input.reason}</p>}
          </div>
          {input.amount && <span className="hr-body-medium shrink-0">{rupees(input.amount)}</span>}
          {mayType && <Button look="tertiary" size="small" aria-label={`Take out ${moneyName(input)} of ${employee.name}`} onClick={(event) => { focusCard(event.currentTarget); setAsking({ takeOut: input }); }}>Take out</Button>}
        </div>
      ))}
      {!leave && listed.length === 0 && <p className="hr-sub border-t border-hr-pressed px-4 py-3 text-hr-muted">Nothing is typed for this run.</p>}
      {asking === 'LEAVE' && leave && <LeaveDialog run={run} employee={employee} leave={leave} inputs={inputs} onClose={close} />}
      {asking === 'ADD' && <AmountDialog employee={employee} month={month} run={{ id: run.id, kinds }} onClose={close} />}
      {asking !== null && typeof asking === 'object' && <TakeOutDialog input={asking.takeOut} employee={employee} month={month} onClose={close} />}
    </Card>
  );
}

const A_NUMBER = /^\d{1,3}(\.\d{1,2})?$/;
const LABELS: Record<RunNumberKind, string> = {
  LEAVE_DAYS: 'Unused days of earned leave', DAYS_WORKED: 'Days worked', PAY_BEFORE: 'Pay before the new payroll', EARLIER_DAYS: 'Days worked in the last month with work', EARLIER_PAY: 'Pay of the last month with work',
};
function labelOf(kind: RunNumberKind, { months, before }: NonNullable<RunTyped['leave']>): string {
  if (kind === 'DAYS_WORKED') return `Days worked, ${monthsText(months.from, months.to)}`;
  return kind === 'PAY_BEFORE' && before ? `Pay of ${monthsText(before.from, before.to)}` : LABELS[kind];
}

/** The numbers from which the server works out what the unused leave is worth. */
function LeaveDialog({ run, employee, leave: openedWith, inputs, onClose }: { run: FullRun; employee: InputPerson['employee']; leave: NonNullable<RunTyped['leave']>; inputs: PayInput[]; onClose: () => void }) {
  const save = useSaveRunNumbers();
  const [leave] = useState(openedWith);
  /** What is stored, as far as this window knows: nobody writes over what somebody else has typed since. */
  const [stored, setStored] = useState(() => new Map<RunNumberKind, PayInput | undefined>(LEAVE_KINDS.map((kind) => [kind, inputOf(inputs, kind)])));
  const valueOf = (kind: RunNumberKind) => { const input = stored.get(kind); return (isPay(kind) ? input?.amount : input?.number) ?? ''; };
  const [typed, setTyped] = useState<Partial<Record<RunNumberKind, string>>>(() => (stored.get('LEAVE_DAYS') || leave.left === null ? {} : { LEAVE_DAYS: leave.left }));
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(NO_PROBLEM);
  const [isOld, setIsOld] = useState(false);
  const [saved, setSaved] = useState<RunNumberKind[]>([]);
  const keys = useRef(new Map<RunNumberKind, RequestKey>());
  const shown = (kind: RunNumberKind) => typed[kind] ?? valueOf(kind);
  const hasDays = Number(shown('LEAVE_DAYS')) > 0;
  const kinds: RunNumberKind[] = ['LEAVE_DAYS', ...(hasDays ? furtherKinds(shown('DAYS_WORKED'), !!leave.before) : [])];
  const isSame = (kind: RunNumberKind) => !!stored.get(kind) && Number(shown(kind).trim()) === Number(valueOf(kind));

  function wrongOf(kind: RunNumberKind): string | null {
    const value = shown(kind).trim();
    if (kind === 'PAY_BEFORE') return AN_AMOUNT.test(value) || /^0+(\.0{1,2})?$/.test(value) ? null : 'Type an amount, such as 18000. Type 0 when there was no pay.';
    if (kind === 'EARLIER_PAY') return AN_AMOUNT.test(value) ? null : WRONG_AMOUNT;
    if (!A_NUMBER.test(value) || (kind === 'EARLIER_DAYS' && Number(value) === 0)) return kind === 'LEAVE_DAYS' ? 'Type how many days are left. 0 when none are.' : 'Type a number of days, such as 25 or 25.5.';
    return kind === 'LEAVE_DAYS' && leave.left !== null && Number(value) > Number(leave.left) ? `At most ${leave.left} days of earned leave are left.` : null;
  }

  async function submit() {
    setSaved([]);
    const wrong = Object.fromEntries(kinds.flatMap((kind) => { const text = wrongOf(kind); return text ? [[kind, text]] : []; }));
    const changed = kinds.filter((kind) => !isSame(kind));
    if (changed.length > 0 && !reason.trim()) wrong.reason = 'Write why.';
    setProblem({ fields: wrong, window: '' });
    if (Object.keys(wrong).length > 0) return;
    if (changed.length === 0) return onClose();
    const { saved: done, refused } = await save.mutateAsync(changed.map((kind) => {
      const value = shown(kind).trim();
      const input = { employeeId: employee.id, month: monthOf(run), runId: run.id, kind, ...(isPay(kind) ? { amount: value } : { number: value }), replaces: stored.get(kind)?.id ?? null, reason: reason.trim() };
      // The same content again goes with the same key, so that a lost answer saves nothing twice.
      const key = requestKeyFor(keys.current.get(kind) ?? null, input);
      keys.current.set(kind, key);
      return { ...input, key: key.key };
    }));
    if (!refused) {
      showActionSuccess({ message: `Saved for ${employee.name}` });
      return onClose();
    }
    setStored((now) => new Map([...now, ...done.map((input) => [input.kind as RunNumberKind, input] as const)]));
    setSaved(done.map(({ kind }) => kind as RunNumberKind));
    setIsOld(getApiErrorCode(refused.error) === 'CHANGED_MEANWHILE');
    const { fields: { reason: ofReason, ...ofNumber }, window } = saveProblem(refused.error, ['number', 'amount', 'reason']);
    const [text] = Object.values(ofNumber);
    setProblem({ fields: { ...(ofReason && { reason: ofReason }), ...(text && { [refused.kind]: text }) }, window });
  }
  const field = (kind: RunNumberKind, helper: string) => kinds.includes(kind) && (
    <TextField label={labelOf(kind, leave)} inputMode="decimal" autoComplete="off" helper={helper} value={shown(kind)} onChange={(value) => setTyped((now) => ({ ...now, [kind]: value }))} error={problem.fields[kind]} />
  );
  return (
    <SetupWindow title="Unused leave" subtitle={employee.name} form={{ busy: save.isPending, problem, isOld }} onClose={onClose} onSubmit={() => void submit()}>
      {field('LEAVE_DAYS', leave.left === null ? 'Type 0 when none are left.' : `By the leave of ${employee.name} here ${leave.left} are left on the last working day.`)}
      {field('DAYS_WORKED', `Days on which ${employee.name} really worked, without days off, holidays and leave. 0 when there were none.`)}
      {field('PAY_BEFORE', 'The new payroll does not know it. Without extra time.')}
      {field('EARLIER_DAYS', 'The last month before these in which there was work says what a day of leave is worth.')}
      {field('EARLIER_PAY', 'Of that same month, without extra time. Name the month in the reason.')}
      <TextArea label="Reason" helper="Everybody who sees pay can read it." maxLength={500} value={reason} onChange={setReason} error={problem.fields.reason} />
      {saved.length > 0 && <Banner tone="info" title={`Saved before that: ${saved.map((kind) => LABELS[kind]).join(', ')}.`} />}
    </SetupWindow>
  );
}
