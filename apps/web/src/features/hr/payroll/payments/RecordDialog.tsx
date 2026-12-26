import { useRef, useState } from 'react';
import type { FullRun } from '@/hooks/use-payroll';
import { useRecordPayments, type PaymentFile, type PaymentHow, type RunPayment } from '@/hooks/use-run-payments';
import { showActionSuccess } from '@/lib/action-feedback';
import { unfinishedInputs } from '../../employees/typed-inputs';
import { NO_PROBLEM, saveProblem } from '../../roster/save-problem';
import { Banner, Button, DetailList, DetailRow } from '../../ui/basics';
import { CancelButton, Modal } from '../../ui/dialogs';
import { ChoiceCards, TextField, type Choice } from '../../ui/fields';
import { companyToday, people, rupees } from '../payroll-format';
import { MoneyAccountField, useMoneyAccount } from './MoneyAccount';
import { isSaid, NotPaidTicks, SAY_FIRST } from './NotPaidTicks';
import { fileText, refusalOf, sumOf } from './payment-text';
import { useGone } from './use-gone';

type Way = PaymentHow | 'FILE';
const BY_HAND: Choice<Way>[] = [{ value: 'BANK', title: 'Bank transfer by hand' }, { value: 'UPI', title: 'UPI' }, { value: 'CHEQUE', title: 'Cheque' }, { value: 'CASH', title: 'Cash' }];
const REFERENCES: Record<Exclude<Way, 'CASH'>, string> = { FILE: 'The number that the bank gave the whole file.', BANK: 'The number from the bank.', UPI: 'The number from the UPI app.', CHEQUE: 'The number of the cheque.' };

type RecordProps = { run: FullRun; payments: RunPayment[]; files: PaymentFile[]; /** Somebody of them has no payslip yet, and gets it now. */ givesPayslips: boolean; onClose: () => void; /** The list was another one. */ onOld: (sentence: string) => void };

/** Says how these people were paid. `payments`, `files`: as they were when the window opened, because that was compared with the bank. */
export function RecordDialog({ run, payments, files, givesPayslips, onClose, onOld }: RecordProps) {
  const record = useRecordPayments(run.id);
  const [today] = useState(companyToday);
  // Only when everybody stands in the same one.
  const [{ fileId: first }] = payments;
  const oneFile = first && payments.every(({ fileId }) => fileId === first) ? first : null;
  const [way, setWay] = useState<Way | ''>(oneFile ? 'FILE' : '');
  const [date, setDate] = useState(today);
  const [reference, setReference] = useState('');
  const [said, setSaid] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState(NO_PROBLEM);
  const gone = useGone();
  const dayBox = useRef<HTMLDivElement>(null);
  const paidBy = way === 'FILE' ? oneFile : null;
  const how = way === 'FILE' ? 'BANK' : way || null;
  const money = useMoneyAccount({ run, how, date });
  const [total, hasSaid] = [sumOf(payments), isSaid(payments, said, paidBy)];
  const choices: Choice<Way>[] = [...(oneFile ? [{ value: 'FILE' as const, title: `By ${fileText(files, oneFile)}`, body: 'The bank has paid what stands in it.' }] : []), ...BY_HAND];

  async function submit() {
    const wrong = {
      ...(!way && { how: 'Choose how it was paid.' }), ...(!date && { date: 'Choose a day.' }), ...(date > today && { date: 'The day cannot be after today.' }),
      ...(way !== 'CASH' && !reference.trim() && { reference: 'Type the reference.' }), ...money.wrong, ...unfinishedInputs(dayBox.current),
    };
    setProblem({ fields: wrong, window: '' });
    if (!how || Object.keys(wrong).length > 0) return;
    try {
      const { released } = await record.mutateAsync({
        ids: payments.map(({ id }) => id), how, date, reference: way === 'CASH' ? null : reference.trim(), fileId: paidBy,
        notPaidBy: [...said].filter((id) => id !== paidBy), expectedTotal: total, ...money.sent,
      });
      showActionSuccess({ message: `Recorded for ${people(payments.length)}${released ? `, ${released} ${released === 1 ? 'payslip' : 'payslips'} given out` : ''}` });
      onClose();
    } catch (error: unknown) {
      const { text, isOld } = refusalOf(error, 'No answer came. Look at the list whether the payment is recorded, before you record it again.');
      if (isOld || gone.current) { onOld(text); onClose(); } else setProblem(saveProblem(error, ['how', 'date', 'reference', 'booksAccountId']));
    }
  }
  return (
    <Modal
      title={`Record the payment of ${people(payments.length)}`}
      subtitle="This records the payment. It does not move money."
      busy={record.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={record.isPending} onClick={onClose} /><Button type="submit" disabled={way !== '' && !(hasSaid && money.isReady)} busy={record.isPending && 'Saving'}>Record payment</Button></>}
    >
      <DetailList><DetailRow label="Together">{rupees(total)}</DetailRow></DetailList>
      {givesPayslips && <p className="hr-sub text-hr-muted">Their payslips are given out with it.</p>}
      <ChoiceCards legend="How they were paid" quietLegend value={way} onChange={setWay} choices={choices} error={problem.fields.how} />
      {way && <NotPaidTicks payments={payments} files={files} paidBy={paidBy} said={said} onSay={setSaid} />}
      {way && !hasSaid && <p className="hr-foot text-hr-muted">{SAY_FIRST}</p>}
      {way === 'CASH' && <Banner tone="info" title="A shop that opens on all 365 days with the state's permission has to pay wages into a bank account." />}
      <div ref={dayBox}><TextField label="Day of the payment" name="date" type="date" max={today} value={date} onChange={setDate} error={problem.fields.date} /></div>
      {way && way !== 'CASH' && <TextField label="Reference" autoComplete="off" maxLength={100} helper={REFERENCES[way]} value={reference} onChange={setReference} error={problem.fields.reference} />}
      <MoneyAccountField money={money} run={run} label="Paid from" isHidden={!!run.ownerOnly || payments.some((payment) => payment.isHidden)} error={problem.fields.booksAccountId} />
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}
