import { useRef, useState } from 'react';
import type { FullRun } from '@/hooks/use-payroll';
import { useChangePayment, type PaymentFile, type RunPayment } from '@/hooks/use-run-payments';
import { showActionSuccess } from '@/lib/action-feedback';
import { unfinishedInputs } from '../../employees/typed-inputs';
import { NO_PROBLEM, saveProblem } from '../../roster/save-problem';
import { Banner, Button } from '../../ui/basics';
import { CancelButton, Modal } from '../../ui/dialogs';
import { TextArea, TextField } from '../../ui/fields';
import { companyToday, rupees } from '../payroll-format';
import { MoneyAccountField, useMoneyAccount } from './MoneyAccount';
import { isSaid, NotPaidTicks, SAY_FIRST } from './NotPaidTicks';
import { capital, fileText, ONLY_HR_READS, refusalOf } from './payment-text';
import { useGone } from './use-gone';

export type PaymentStep = 'hold' | 'release' | 'CAME_BACK' | 'MISTAKE';
const WORDS: Record<PaymentStep, { title: string; text: string; button: string; done: (name: string) => string }> = {
  hold: { title: 'Hold this salary?', text: 'The payslip stays as it is. The money waits until somebody releases it.', button: 'Hold the salary', done: (name) => `The salary of ${name} is held` },
  release: { title: 'Release this salary?', text: 'The person is then to be paid again.', button: 'Release it', done: (name) => `The salary of ${name} is to be paid` },
  CAME_BACK: { title: 'The payment came back?', text: 'The bank gave the money back. The person is then to be paid again, so check the account first.', button: 'It came back', done: (name) => `${name} is to be paid again` },
  MISTAKE: { title: 'Recorded by mistake?', text: 'Only when no money was sent. The person is then to be paid again.', button: 'It was a mistake', done: (name) => `${name} is to be paid again` },
};

type ChangeProps = { run: FullRun; payment: RunPayment; step: PaymentStep; files: PaymentFile[]; onClose: () => void; onOld: (sentence: string) => void };

/** One step with the payment of one person, with a reason. */
export function ChangePaymentDialog({ run, payment, step, files, onClose, onOld }: ChangeProps) {
  const change = useChangePayment();
  const [today] = useState(companyToday);
  const [reason, setReason] = useState('');
  const [date, setDate] = useState(today);
  const [said, setSaid] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState(NO_PROBLEM);
  const gone = useGone();
  const dayBox = useRef<HTMLDivElement>(null);
  const { title, text, button, done } = WORDS[step];
  const isUndo = step === 'CAME_BACK' || step === 'MISTAKE';
  const paidOn = payment.paidOn ?? '';
  // With an entry the books turn that one round. Without one they have to hear where the money is.
  const money = useMoneyAccount({ run, how: payment.how, date, isNeeded: step === 'CAME_BACK' && !payment.inBooks });
  const hasSaid = step !== 'hold' || isSaid([payment], said);

  async function submit() {
    const wrong = { ...(!reason.trim() && { reason: 'Write why.' }), ...(isUndo && (!date || date < paidOn || date > today) && { date: 'Choose a day from the payment to today.' }), ...money.wrong, ...unfinishedInputs(dayBox.current) };
    setProblem({ fields: wrong, window: '' });
    if (Object.keys(wrong).length > 0) return;
    const common = { id: payment.id, reason: reason.trim() };
    try {
      await change.mutateAsync(isUndo ? { ...common, step: 'undo', as: step, date, ...(money.sent.booksAccountId && { booksAccountId: money.sent.booksAccountId }) } : step === 'hold' ? { ...common, step, notPaidBy: [...said] } : { ...common, step });
      showActionSuccess({ message: done(payment.employee.name) });
      onClose();
    } catch (error: unknown) {
      const { text: sentence, isOld } = refusalOf(error, 'No answer came. Look at the list whether it is saved.');
      if (isOld || gone.current) { onOld(sentence); onClose(); } else setProblem(saveProblem(error, ['reason', 'date', 'booksAccountId']));
    }
  }
  return (
    <Modal
      title={title}
      subtitle={`${payment.employee.name}, ${rupees(payment.amount)}`}
      busy={change.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={change.isPending} onClick={onClose} /><Button type="submit" disabled={!hasSaid || money.isWaiting} busy={change.isPending && 'Saving'}>{button}</Button></>}
    >
      <p className="hr-body">{text}</p>
      {step === 'MISTAKE' && payment.fileId && <Banner tone="warning" title={`${capital(fileText(files, payment.fileId))} still holds this person.`} message="As long as it can be uploaded, the bank can pay from it." />}
      {step === 'hold' && <NotPaidTicks payments={[payment]} files={files} said={said} onSay={setSaid} />}
      {!hasSaid && <p className="hr-foot text-hr-muted">{SAY_FIRST}</p>}
      {isUndo && <div ref={dayBox}><TextField label={step === 'CAME_BACK' ? 'Day on which it came back' : 'Day on which it was noticed'} name="date" type="date" min={paidOn} max={today} value={date} onChange={setDate} error={problem.fields.date} /></div>}
      <MoneyAccountField money={money} run={run} label="Came to" isHidden={!!run.ownerOnly || payment.isHidden} error={problem.fields.booksAccountId} />
      <TextArea label="Reason" helper={ONLY_HR_READS} maxLength={500} value={reason} onChange={setReason} error={problem.fields.reason} />
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}
