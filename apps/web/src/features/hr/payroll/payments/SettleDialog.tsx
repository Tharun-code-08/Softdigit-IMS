import { useState } from 'react';
import { useBankAnswer } from '@/hooks/use-bank-pay';
import type { RunPayment } from '@/hooks/use-run-payments';
import { showActionSuccess } from '@/lib/action-feedback';
import { NO_PROBLEM, saveProblem } from '../../roster/save-problem';
import { Banner, Button, DetailList, DetailRow } from '../../ui/basics';
import { CancelButton, Modal } from '../../ui/dialogs';
import { TextArea, TextField } from '../../ui/fields';
import { companyToday, rupees } from '../payroll-format';
import { refusalOf } from './payment-text';
import { useGone } from './use-gone';

type SettleProps = { payment: RunPayment; as: 'PAID' | 'NOT_PAID'; onClose: () => void; onOld: (sentence: string) => void };

/** The Owner says what the bank did, when the app cannot find it out. */
export function SettleDialog({ payment, as, onClose, onOld }: SettleProps) {
  const answer = useBankAnswer();
  const [today] = useState(companyToday);
  const [date, setDate] = useState(today);
  const [text, setText] = useState('');
  const [problem, setProblem] = useState(NO_PROBLEM);
  const gone = useGone();
  const paid = as === 'PAID';

  async function submit() {
    const wrong = { ...(!date && { date: 'Choose a day.' }), ...(!paid && !text.trim() && { reason: 'Write how you know.' }) };
    setProblem({ fields: wrong, window: '' });
    if (Object.keys(wrong).length > 0) return;
    try {
      await answer.mutateAsync({ id: payment.id, as, date, ...(paid ? { reference: text.trim() || undefined } : { reason: text.trim() }) });
      showActionSuccess({ message: paid ? 'Recorded as paid' : 'Recorded as not paid' });
      onClose();
    } catch (error: unknown) {
      const refused = refusalOf(error, 'No answer came. Look at the list before you say it again.');
      if (refused.isOld || gone.current) { onOld(refused.text); onClose(); } else setProblem(saveProblem(error, ['date', 'reference', 'reason']));
    }
  }
  return (
    <Modal
      title={`${paid ? 'The bank paid' : 'The bank did not pay'} ${payment.employee.name}`}
      subtitle="Look at your bank statement or the bank's own page first."
      busy={answer.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={answer.isPending} onClick={onClose} /><Button type="submit" busy={answer.isPending && 'Saving'}>{paid ? 'It was paid' : 'It was not paid'}</Button></>}
    >
      <DetailList><DetailRow label="Amount">{rupees(payment.amount)}</DetailRow></DetailList>
      {!paid && <Banner tone="warning" title="Only if the statement shows no payment. If the bank still pays it and you pay it again by a file or by hand, the person is paid twice." />}
      <TextField label={paid ? 'Day of the payment' : 'Day you checked'} name="date" type="date" max={today} value={date} onChange={setDate} error={problem.fields.date} />
      {paid
        ? <TextField label="Reference" autoComplete="off" maxLength={100} helper="The number on the statement. Can stay empty." value={text} onChange={setText} error={problem.fields.reference} />
        : <TextArea label="How you know" maxLength={500} helper="Only the Owner and HR can read this." value={text} onChange={setText} error={problem.fields.reason} />}
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}
