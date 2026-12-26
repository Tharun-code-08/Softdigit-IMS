import { useRef, useState } from 'react';
import { useSetPayFacts, type EmployeePay } from '@/hooks/use-employee-pay';
import { formatDate, formatMonth } from '../data/dates';
import { FIRST_EMPLOYEE_YEAR, unfinishedInputs, yearProblem } from '../employees/typed-inputs';
import { SetupWindow, useSetupForm } from '../payroll/setup/setup-window';
import { Button, Card, CardTitle, DetailRow, Note } from '../ui/basics';
import { Checkbox, SelectField, TextArea, TextField, type Option } from '../ui/fields';
import type { CoverDialogProps } from './CoverDialogs';
import { DISABILITY_HELP } from './salary-text';

type Facts = NonNullable<EmployeePay['facts']>;

/** Only for the Owner and HR: one of these facts is a disability. */
export function FactsCard({ facts: { disabilityFrom, notPaidFrom, notPaidReason, ptFreeReason }, onChange }: { facts: Facts; onChange?: () => void }) {
  return (
    <Card aria-label="Facts for PF, ESI and tax">
      <CardTitle action={onChange && <Button look="secondary" size="small" aria-label="Change the facts" onClick={onChange}>Change</Button>}>Facts for PF, ESI and tax</CardTitle>
      <dl className="border-t border-hr-pressed">
        <DetailRow label="Disability">{disabilityFrom ? `From ${formatDate(disabilityFrom)}` : 'None'}</DetailRow>
        <DetailRow label="Not paid through payroll">{notPaidFrom ? `From ${formatMonth(notPaidFrom)}` : 'No'}</DetailRow>
        {ptFreeReason !== undefined && <DetailRow label="Free from professional tax">{ptFreeReason ? 'Yes' : 'No'}</DetailRow>}
      </dl>
      {notPaidReason && <p className="hr-sub border-t border-hr-pressed px-4 py-3 wrap-anywhere">Reason: {notPaidReason}</p>}
      {ptFreeReason && <p className="hr-sub border-t border-hr-pressed px-4 py-3 wrap-anywhere">Why free from professional tax: {ptFreeReason}</p>}
    </Card>
  );
}

const PAID = 'paid';

/** The month that is saved can stay, also when it is not one of `months` any more. */
const notPaidOptions = (months: Option[], saved: string | null): Option[] => [
  { value: PAID, label: 'No, payroll pays this person' },
  ...[...(saved && !months.some(({ value }) => value === saved) ? [saved] : []), ...months.map(({ value }) => value)].map((month) => ({ value: month, label: `From ${formatMonth(month)}` })),
];

export function FactsDialog({ employeeId, name, pay: openedWith, months, onClose }: Omit<CoverDialogProps, 'asked'>) {
  const form = useSetupForm(useSetPayFacts(employeeId), onClose);
  const [{ version, facts }] = useState(openedWith);
  const [disabilityFrom, setDisabilityFrom] = useState(facts!.disabilityFrom ?? '');
  const [notPaidFrom, setNotPaidFrom] = useState(facts!.notPaidFrom ?? PAID);
  const [reason, setReason] = useState(facts!.notPaidReason ?? '');
  const savedFree = facts!.ptFreeReason;
  const [isFree, setIsFree] = useState(!!savedFree);
  const [freeReason, setFreeReason] = useState(savedFree ?? '');
  const dayBox = useRef<HTMLDivElement>(null);
  const isPaid = notPaidFrom === PAID;

  function submit() {
    const free = isFree ? freeReason.trim() : null;
    const dayProblem = disabilityFrom && yearProblem(disabilityFrom, FIRST_EMPLOYEE_YEAR);
    return form.submit(
      { disabilityFrom: disabilityFrom || null, notPaidFrom: isPaid ? null : notPaidFrom, notPaidReason: isPaid ? null : reason.trim(), ...(savedFree !== undefined && free !== savedFree && { ptFreeReason: free }), version },
      {
        done: 'Facts saved',
        fields: ['disabilityFrom', 'notPaidFrom', ...(isPaid ? [] : ['notPaidReason']), ...(isFree ? ['ptFreeReason'] : [])],
        wrong: { ...(dayProblem && { disabilityFrom: dayProblem }), ...(!isPaid && !reason.trim() && { notPaidReason: 'Write why this person is not paid through payroll.' }), ...(free === '' && { ptFreeReason: 'Write why this person is free from it.' }), ...unfinishedInputs(dayBox.current) },
      },
    );
  }
  const { fields } = form.problem;
  return (
    <SetupWindow title="Facts for PF, ESI and tax" subtitle={name} form={form} onClose={onClose} onSubmit={() => void submit()}>
      <div ref={dayBox}><TextField label="Disability from" name="disabilityFrom" type="date" helper={DISABILITY_HELP} value={disabilityFrom} onChange={setDisabilityFrom} error={fields.disabilityFrom} /></div>
      <SelectField label="Not paid through payroll" value={notPaidFrom} onChange={setNotPaidFrom} options={notPaidOptions(months, facts!.notPaidFrom)} error={fields.notPaidFrom} />
      {!isPaid && (
        <>
          <Note icon="info">The new payroll asks nothing about this person. A run of the payroll of before goes on paying the lines that are set.</Note>
          <TextArea label="Reason" maxLength={500} value={reason} onChange={setReason} error={fields.notPaidReason} />
        </>
      )}
      {/* An older server does not know it. */}
      {savedFree !== undefined && <Checkbox showLabel label="Free from professional tax" checked={isFree} onChange={setIsFree} />}
      {isFree && <TextArea label="Why free from professional tax" helper="Only the Owner and HR read it. Write nothing about the health itself." maxLength={500} value={freeReason} onChange={setFreeReason} error={fields.ptFreeReason} />}
    </SetupWindow>
  );
}
