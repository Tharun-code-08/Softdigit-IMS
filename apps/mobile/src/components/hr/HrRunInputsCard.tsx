import { useState } from 'react';
import { DetailField } from '@/components/DetailField';
import { HrMoneyField, HrReasonField, HrTextField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrTypedInputs } from '@/components/hr/HrInputParts';
import { HrAmountSheet, HrTakeOutInputSheet } from '@/components/hr/HrInputSheets';
import { HrButtons, HrSection, HrText } from '@/components/hr/HrParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { useSaveInTurn } from '@/hooks/use-hr-pay-inputs';
import { amountKinds } from '@/lib/hr/amount-form';
import { isMoneyKind } from '@/lib/hr/input-text';
import { LEAVE_KINDS, type LeaveKind, type PayInput, type PayInputs, type RunTyped, type UnusedLeave } from '@/lib/hr/input-types';
import { LEAVE_LABELS, leaveFacts, leaveForm, leaveHelp, leaveLabel, leavePlan, typedFor, type LeaveForm } from '@/lib/hr/leave-pay-form';
import type { PersonRef } from '@/lib/hr/people';
import type { FullRun } from '@/lib/hr/run-types';
import { storedIn } from '@/lib/hr/save-in-turn';

type Props = {
  run: FullRun;
  typed: RunTyped;
  employee: PersonRef;
  /** Something can be typed for this person now. */
  mayType: boolean;
  /** It is the newest list. */
  isFresh: boolean;
  sender: HrSender;
  read: (month: string) => Promise<PayInputs | null>;
  /** For a page with a button at its foot: whether one of the windows is open, which have fields of their own. */
  onWindow?: (isOpen: boolean) => void;
};
/** With what was there when the window opened. */
type Asking = { window: 'leave'; leave: UnusedLeave; inputs: PayInput[] } | { window: 'amount' } | { window: 'take-out'; input: PayInput };

/** What is typed for one person and this leaver or extra run alone. For a leaver also the unused leave. The website's payroll/run/RunInputs. */
export function HrRunInputsCard({ run, typed: { takes, inputs, leave }, employee, mayType, isFresh, sender, read, onWindow }: Props) {
  /** Its window stays also when nothing can be typed any more: it may be saying why what was typed in it was refused. */
  const [asking, setAsking] = useState<Asking | null>(null);
  function ask(next: Asking | null) {
    setAsking(next);
    onWindow?.(next !== null);
  }
  // A payment that was held stays held in the next approval, and stands here when the run comes back.
  const listed = inputs.filter(({ kind }) => isMoneyKind(kind) || kind === 'HOLD');
  const hasDays = inputs.some(({ kind }) => kind === 'LEAVE_DAYS');
  const isBlocked = sender.isBusy(employee.id) || !isFresh;
  const shared = { employee, month: run.month, sender, onClose: () => ask(null) };
  return (
    <HrSection title={run.type === 'LEAVER' ? 'Last pay' : employee.name}>
      {leave ? leaveFacts(inputs, leave).map(({ label, value }) => <DetailField key={label} label={label} value={value} />) : null}
      <HrTypedInputs inputs={listed} name={employee.name} isBlocked={isBlocked} onTakeOut={mayType ? (input) => ask({ window: 'take-out', input }) : undefined} />
      {!leave && listed.length === 0 ? <HrText tone="muted">Nothing is typed for this run.</HrText> : null}
      {mayType ? (
        <HrButtons>
          {leave ? <Button label={hasDays ? 'Change the unused leave' : 'Type the unused leave'} variant="secondary" size="sm" fullWidth={false} disabled={isBlocked} onPress={() => ask({ window: 'leave', leave, inputs })} /> : null}
          {amountKinds(takes, []).length > 0 ? <Button label="Type an amount" variant="secondary" size="sm" fullWidth={false} disabled={isBlocked} accessibilityLabel={`Type an amount for ${employee.name}`} onPress={() => ask({ window: 'amount' })} /> : null}
        </HrButtons>
      ) : null}
      {asking?.window === 'leave' ? <UnusedLeaveSheet run={run} employee={employee} leave={asking.leave} inputs={asking.inputs} sender={sender} read={read} onClose={shared.onClose} /> : null}
      {asking?.window === 'amount' ? <HrAmountSheet {...shared} run={{ id: run.id, takes }} /> : null}
      {asking?.window === 'take-out' ? <HrTakeOutInputSheet {...shared} input={asking.input} /> : null}
    </HrSection>
  );
}

/** The numbers from which the server works out what the unused leave is worth. */
function UnusedLeaveSheet({ run, employee: { id: employeeId, name }, leave, inputs, sender, read, onClose }: { run: FullRun; employee: PersonRef; leave: UnusedLeave; inputs: PayInput[]; sender: HrSender; read: Props['read']; onClose: () => void }) {
  const form = useHrForm<LeaveForm>({ start: leaveForm(storedIn(inputs, LEAVE_KINDS), leave), isTakenOnce: true });
  const planOf = (values: LeaveForm) => leavePlan(values, { employeeId, month: run.month, runId: run.id, leave });
  const { save, savedBefore } = useSaveInTurn<LeaveKind, LeaveForm>({
    form,
    sender,
    about: employeeId,
    kinds: LEAVE_KINDS,
    formOf: (stored) => leaveForm(stored, leave),
    planOf,
    read: async () => {
      const found = typedFor((await read(run.month))?.run?.people, employeeId);
      return found ? storedIn(found.inputs, LEAVE_KINDS) : null;
    },
  });
  async function submit() {
    const end = await save();
    if (!end) return;
    if (end === 'SAVED') showToast(`Saved for ${name}`);
    onClose();
  }
  return (
    <HrFormSheet title="Unused leave" subtitle={name} form={form} label="Save" disabled={sender.isBusy(employeeId)} onSave={() => void submit()} onClose={onClose}>
      {planOf(form.values).asked.map((kind) => {
        const field = { label: leaveLabel(kind, leave), hint: leaveHelp(kind, name, leave), ...form.field(kind) };
        return kind === 'PAY_BEFORE' || kind === 'EARLIER_PAY' ? <HrMoneyField key={kind} {...field} /> : <HrTextField key={kind} keyboardType="decimal-pad" {...field} />;
      })}
      <HrReasonField hint="Everybody who sees pay can read it." {...form.field('reason')} />
      {savedBefore.length > 0 ? <HrSheetText tone="info">{`Saved before that: ${savedBefore.map((kind) => LEAVE_LABELS[kind]).join(', ')}.`}</HrSheetText> : null}
    </HrFormSheet>
  );
}
