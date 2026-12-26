import { useState } from 'react';
import { useStartPayroll, useTakeBackStart, type OpenPoint, type PaySetup } from '@/hooks/use-pay-setup';
import { formatDate, formatMonth } from '../../data/dates';
import { salaryTabPath } from '../../employees/form-link';
import { TextLink } from '../../ui/basics';
import { Checkbox } from '../../ui/fields';
import { dayBefore, people } from '../payroll-format';
import { SetupWindow, useSetupForm } from './setup-window';

/** What is open, each with the page where it is put right. Without one it is Pay setup itself. */
export function OpenPoints({ points }: { points: OpenPoint[] }) {
  return (
    <ul className="hr-sub list-disc space-y-1 pl-5">
      {points.map(({ code, text, link }) => <li key={code + text}>{link ? <TextLink to={link}>{text}</TextLink> : text}</li>)}
    </ul>
  );
}

type Details = { open?: OpenPoint[]; people?: { id: string; name: string }[] };
/** What a refusal names: the points of a start, or the people that it is about. */
const detailsOf = (refusal: unknown): Details => (refusal as { response?: { data?: { error?: { details?: Details } } } } | undefined)?.response?.data?.error?.details ?? {};

/** The two things that go with a start only when the Owner agrees. Null: nobody has asked for it yet. */
const NOT_ASKED = { endOldDeductions: null, deleteDrafts: null } as { endOldDeductions: boolean | null; deleteDrafts: boolean | null };

/** Starts the new payroll with one month. The server says what still stops it, and each time the whole list. */
export function StartDialog({ setup: { month, version }, onClose }: { setup: PaySetup; onClose: () => void }) {
  const form = useSetupForm(useStartPayroll(), onClose);
  const [open, setOpen] = useState<OpenPoint[]>([]);
  const [agreed, setAgreed] = useState(NOT_ASKED);
  const { endOldDeductions, deleteDrafts } = agreed;

  async function submit() {
    setOpen([]);
    const refusal = await form.submit(
      { firstMonth: month, endOldDeductions: endOldDeductions === true, deleteDrafts: deleteDrafts === true, version },
      { done: `The new payroll starts in ${formatMonth(month)}` },
    );
    const points = detailsOf(refusal).open ?? [];
    const has = (code: string) => points.some((point) => point.code === code);
    setOpen(points);
    // A question that was asked stays: the server no longer lists what was agreed to.
    setAgreed((now) => ({
      endOldDeductions: now.endOldDeductions ?? (has('OLD_DEDUCTIONS') ? false : null),
      deleteDrafts: now.deleteDrafts ?? (has('DRAFT_EXISTS') ? false : null),
    }));
  }
  return (
    <SetupWindow
      title={`Start the new payroll in ${formatMonth(month)}`}
      form={form}
      save="Start"
      saving="Starting"
      onClose={onClose}
      onSubmit={() => void submit()}
      more={(
        <>
          {open.length > 0 && <OpenPoints points={open} />}
          {endOldDeductions !== null && <Checkbox showLabel label={`End the old deductions on ${formatDate(dayBefore(`${month}-01`))}`} checked={endOldDeductions} onChange={(on) => setAgreed({ ...agreed, endOldDeductions: on })} />}
          {deleteDrafts !== null && <Checkbox showLabel label={`Delete the drafts for ${formatMonth(month)} and later, with everything typed into them`} checked={deleteDrafts} onChange={(on) => setAgreed({ ...agreed, deleteDrafts: on })} />}
        </>
      )}
    >
      <p className="hr-body">From {formatMonth(month)} on the new payroll makes the runs. Months before it stay as they are and are never worked out again.</p>
      <p className="hr-body">Its runs can be calculated, reviewed and approved. Payments are not ready yet.</p>
    </SetupWindow>
  );
}

/** Goes back to the older payroll. What the start did to the pay of people comes back, unless the Owner says no. */
export function TakeBackStartDialog({ setup: { firstMonth, endedPeople, version }, onClose }: { setup: PaySetup; onClose: () => void }) {
  const form = useSetupForm(useTakeBackStart(), onClose);
  const [bringBack, setBringBack] = useState(true);
  /** Whoever has a percentage in their pay. It has to go first. */
  const [withPercentage, setWithPercentage] = useState<OpenPoint[]>([]);
  const month = formatMonth(firstMonth!);

  async function submit() {
    setWithPercentage([]);
    const refusal = await form.submit({ bringBack, version }, { done: 'Start taken back' });
    setWithPercentage((detailsOf(refusal).people ?? []).map(({ id, name }) => ({ code: id, text: name, link: salaryTabPath(id) })));
  }
  return (
    <SetupWindow
      title="Take the start back?"
      subtitle={`The new payroll starts in ${month}.`}
      form={form}
      save="Take the start back"
      saving="Taking back"
      danger
      onClose={onClose}
      onSubmit={() => void submit()}
      more={withPercentage.length > 0 && <OpenPoints points={withPercentage} />}
    >
      <p className="hr-body">Payroll then makes the runs from {month} on as it did before. Drafts of the new payroll go, with everything typed for their months.</p>
      <Checkbox showLabel label={endedPeople ? `Bring back the old deductions of ${people(endedPeople)} from ${month} on` : 'Bring back the old deductions'} checked={bringBack} onChange={setBringBack} />
      {!bringBack && !!endedPeople && <p className="hr-body">{people(endedPeople)} then {endedPeople === 1 ? 'stays' : 'stay'} without the deductions that the start has ended.</p>}
    </SetupWindow>
  );
}
