import { useState } from 'react';
import { useApproveDueFile, useDueFileCheck, useMakeDueFile, useMoveDue, usePayDue, useTakeBackDuePayment, type Due, type DueFile, type DuePayment, type OpenFile, type PfFinding } from '@/hooks/use-dues';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatDate } from '../data/dates';
import { companyToday, people, rupees } from '../payroll/payroll-format';
import { SetupWindow, useSetupForm } from '../payroll/setup/setup-window';
import { Banner, Button, DetailList, DetailRow, TextLink } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { Checkbox, ChoiceCards, DateField, TextArea, TextField } from '../ui/fields';
import { Loaded } from '../ui/page';
import { saveFile } from '../ui/save-file';
import { dueName, fileName } from './due-text';
import { DueMoneyFields, useDueMoney } from './DueMoney';

type WindowProps = { due: Due; onClose: () => void };
const AMOUNT = /^\d{1,10}(\.\d{1,2})?$/;
const amountProblem = (text: string) => (AMOUNT.test(text.trim()) ? '' : 'Type an amount such as 5000 or 5000.50.');
const found = (problems: Record<string, string>) => Object.fromEntries(Object.entries(problems).filter(([, problem]) => problem));

const WHOSE = [
  { value: 'NO', title: 'No', body: 'HR sees this payment.' },
  { value: 'YES', title: 'Yes', body: 'It is also for somebody whose pay is hidden. Then only you see what was paid.' },
] as const;

/** What is still to be paid; 0 when more was paid. */
const openAmount = ({ amount, paid }: Due) => Math.max(0, Number(amount) - Number(paid ?? 0)).toFixed(2);

export function PayDueDialog({ due, onClose }: WindowProps) {
  const form = useSetupForm(usePayDue(due.id), onClose);
  // One key for the window: pressed twice, it is entered once.
  const [key] = useState(() => crypto.randomUUID());
  const [paidOn, setPaidOn] = useState(companyToday());
  const [amount, setAmount] = useState(openAmount(due));
  const [interest, setInterest] = useState('');
  const [fee, setFee] = useState('');
  const [challan, setChallan] = useState('');
  const [whose, setWhose] = useState<(typeof WHOSE)[number]['value'] | ''>('');
  // Also when the server asks for it because somebody was hidden since the page was read.
  const asksWhose = due.asksWhose || !!whose || !!form.problem.fields.holdsHidden;
  const money = useDueMoney(due, paidOn, whose === 'YES');
  function submit() {
    const more = { interest: interest.trim(), fee: fee.trim() };
    const problems = { amount: amountProblem(amount), interest: more.interest && amountProblem(more.interest), fee: more.fee && amountProblem(more.fee), challan: challan.trim() ? '' : 'Type the challan number.', holdsHidden: asksWhose && !whose ? 'Choose one of the two.' : '', booksAccountId: money.problem };
    return form.submit(
      { paidOn, amount: amount.trim(), ...(more.interest && { interest: more.interest }), ...(more.fee && { fee: more.fee }), challan: challan.trim(), ...(whose && { holdsHidden: whose === 'YES' }), ...money.sent, key },
      { done: 'Payment entered', fields: ['paidOn', ...Object.keys(problems)], wrong: found(problems) },
    );
  }
  const { fields } = form.problem;
  return (
    <SetupWindow title="Enter a payment" subtitle={dueName(due)} form={form} save="Enter" isReady={money.isReady} onClose={onClose} onSubmit={() => void submit()}>
      <p className="hr-body">Enter each challan on its own. This moves no money: pay at the portal first.</p>
      <DateField label="Paid on" value={paidOn} onChange={setPaidOn} error={fields.paidOn} />
      <TextField label="Amount" helper={`Without interest and fee. ${rupees(openAmount(due))} is open.`} inputMode="decimal" value={amount} onChange={setAmount} error={fields.amount} />
      <TextField label="Interest (optional)" inputMode="decimal" placeholder="0" value={interest} onChange={setInterest} error={fields.interest} />
      <TextField label="Fee or damages (optional)" inputMode="decimal" placeholder="0" value={fee} onChange={setFee} error={fields.fee} />
      <TextField label="Challan number" maxLength={60} value={challan} onChange={setChallan} error={fields.challan} />
      {asksWhose && <ChoiceCards legend="Does this payment hold pay that only you see?" quietLegend value={whose} onChange={setWhose} choices={WHOSE} error={fields.holdsHidden} />}
      <DueMoneyFields due={due} money={money} error={fields.booksAccountId} />
    </SetupWindow>
  );
}

export function MoveDueDialog({ due, onClose }: WindowProps) {
  const form = useSetupForm(useMoveDue(due.id), onClose);
  const [dueOn, setDueOn] = useState(due.dueOn ?? '');
  const [reason, setReason] = useState('');
  function submit() {
    const problems = { dueOn: dueOn ? '' : 'Choose a day.', reason: reason.trim() ? '' : 'Write why.' };
    // The day of the law is no moved one.
    return form.submit({ dueOn: dueOn === due.dueByLaw ? null : dueOn, reason: reason.trim(), version: due.version }, { done: 'Last day changed', fields: ['dueOn', 'reason'], wrong: found(problems) });
  }
  const { fields } = form.problem;
  return (
    <SetupWindow title="Change the last day" subtitle={dueName(due)} form={form} onClose={onClose} onSubmit={() => void submit()}>
      <DateField label="Last day to pay" helper={due.dueByLaw ? `By the law it is ${formatDate(due.dueByLaw)}.` : 'The day of the law is not known for this month.'} value={dueOn} onChange={setDueOn} error={fields.dueOn} />
      <TextArea label="Reason" placeholder="The authority has given more time" maxLength={500} value={reason} onChange={setReason} error={fields.reason} />
    </SetupWindow>
  );
}

export function TakeBackPaymentDialog({ due, payment, onClose }: WindowProps & { payment: DuePayment }) {
  const form = useSetupForm(useTakeBackDuePayment(due.id), onClose);
  const [reason, setReason] = useState('');
  const submit = () => form.submit({ paymentId: payment.id, reason: reason.trim() }, { done: 'Payment taken back', fields: ['reason'], wrong: found({ reason: reason.trim() ? '' : 'Write why.' }) });
  return (
    <SetupWindow title="Take this payment back" subtitle={`${dueName(due)}, challan ${payment.challan}`} form={form} save="Take back" saving="Taking back" danger onClose={onClose} onSubmit={() => void submit()}>
      <p className="hr-body">For a payment that was entered by mistake. It stays in the list with your reason.{payment.account && ' Its entry in the books is turned round.'}</p>
      <TextArea label="Reason" maxLength={500} value={reason} onChange={setReason} error={form.problem.fields.reason} />
    </SetupWindow>
  );
}

export function ApproveFileDialog({ due, file, onClose }: WindowProps & { file: DueFile }) {
  const form = useSetupForm(useApproveDueFile(due.id), onClose);
  const [approvedOn, setApprovedOn] = useState(companyToday());
  const submit = () => form.submit({ fileId: file.id, approvedOn }, { done: 'Return marked as approved', fields: ['approvedOn'] });
  return (
    <SetupWindow title="The portal approved the return" subtitle={`${dueName(due)}, ${fileName(file).toLowerCase()}`} form={form} onClose={onClose} onSubmit={() => void submit()}>
      <p className="hr-body">From then on everybody in this file{file.people !== null && ` (${people(file.people)})`} counts as filed. Who comes later goes into another file for the same month.</p>
      <DateField label="Approved on" value={approvedOn} onChange={setApprovedOn} error={form.problem.fields.approvedOn} />
    </SetupWindow>
  );
}

export const Findings = ({ items }: { items: PfFinding[] }) => <ul className="hr-sub max-h-60 list-disc space-y-1 overflow-y-auto pl-5">{items.map((item) => <li key={`${item.code}:${item.employeeId}`}><FindingText {...item} /></li>)}</ul>;

/** The name leads to where it is put right: the UAN is among the documents of the person. */
function FindingText({ code, employeeId, name, text }: PfFinding) {
  const at = name ? text.indexOf(name) : -1;
  if (!name || at < 0) return text;
  return <>{text.slice(0, at)}<TextLink to={`/hr/employees/${employeeId}${code.includes('UAN') ? '?tab=documents' : ''}`}>{name}</TextLink>{text.slice(at + name.length)}</>;
}

/** Shows what is wrong before the file is made: the portal refuses the whole file for one line. */
export function MakeFileDialog({ due, file, onClose }: WindowProps & { file: OpenFile }) {
  const check = useDueFileCheck(due.id, file);
  const make = useMakeDueFile(due.id);
  const [signAtEnd, setSignAtEnd] = useState(false);
  const canMake = check.data?.stops.length === 0;
  async function submit() {
    try {
      saveFile(await make.mutateAsync({ what: file.what, ownerOnly: file.ownerOnly, signAtEnd }), `pf-${file.what === 'MONTH' ? 'return' : 'arrears'}-${due.month}${file.ownerOnly ? '-owner' : ''}.txt`);
      onClose();
    } catch {
      // The window says it.
    }
  }
  return (
    <Modal
      title={fileName(file)}
      subtitle={dueName(due)}
      busy={make.isPending}
      onClose={onClose}
      footer={<><CancelButton busy={make.isPending} onClick={onClose} /><Button icon="download" disabled={!canMake} busy={make.isPending && 'Making'} onClick={() => void submit()}>Download</Button></>}
    >
      <Loaded query={check}>
        {({ people: count, stops, warnings }) => (
          <>
            <DetailList><DetailRow label="In the file">{people(count)}</DetailRow></DetailList>
            {stops.length > 0 && <><Banner tone="danger" title="The file cannot be made yet" message="Put this right first." /><Findings items={stops} /></>}
            {warnings.length > 0 && <><Banner tone="warning" title="Look at this before you upload the file" /><Findings items={warnings} /></>}
            <Checkbox showLabel label="The portal wants the separator at the end of each line" checked={signAtEnd} onChange={setSignAtEnd} />
          </>
        )}
      </Loaded>
      {make.isError && <Banner tone="danger" title="The file was not made" message={getApiErrorMessage(make.error, 'Try again.')} />}
    </Modal>
  );
}
