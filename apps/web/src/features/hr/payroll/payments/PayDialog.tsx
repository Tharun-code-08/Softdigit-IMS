import { useState } from 'react';
import { useReleaseToBank, type RunBank } from '@/hooks/use-bank-pay';
import type { FullRun } from '@/hooks/use-payroll';
import type { PaymentFile, RunPayment } from '@/hooks/use-run-payments';
import { showActionSuccess } from '@/lib/action-feedback';
import { NO_PROBLEM, saveProblem } from '../../roster/save-problem';
import { Banner, Button, DetailList, DetailRow } from '../../ui/basics';
import { CancelButton, Modal } from '../../ui/dialogs';
import { Checkbox } from '../../ui/fields';
import { companyToday, people, rupees } from '../payroll-format';
import { MoneyAccountField, useMoneyAccount } from './MoneyAccount';
import { isSaid, NotPaidTicks, SAY_FIRST } from './NotPaidTicks';
import { accountText, refusalOf, sumOf } from './payment-text';
import { useGone } from './use-gone';

type PayProps = { run: FullRun; bank: RunBank; payments: RunPayment[]; files: PaymentFile[]; onSent: () => void; onClose: () => void; /** The list was another one. */ onOld: (sentence: string) => void };

/** Sends these salaries to the company's bank. `payments`, `files`: as they were when the window opened, because that was checked. */
export function PayDialog({ run, bank, payments, files, onSent, onClose, onOld }: PayProps) {
  const release = useReleaseToBank(run.id);
  const [today] = useState(companyToday);
  const [said, setSaid] = useState<ReadonlySet<string>>(new Set());
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [problem, setProblem] = useState(NO_PROBLEM);
  const gone = useGone();
  const money = useMoneyAccount({ run, how: 'BANK', date: today });
  const firstTime = payments.filter(({ id }) => bank.firstTime.includes(id));
  const [total, hasSaid, hasChecked] = [sumOf(payments), isSaid(payments, said, null), firstTime.every(({ id }) => checked.has(id))];
  const check = (id: string, isOn: boolean) => setChecked((before) => new Set(isOn ? [...before, id] : [...before].filter((one) => one !== id)));

  async function submit() {
    setProblem({ fields: money.wrong, window: '' });
    if (Object.keys(money.wrong).length > 0) return;
    try {
      const { sent } = await release.mutateAsync({
        payments: payments.map(({ id, accountNow }) => ({ id, bankAccountId: accountNow!.id })), expectedTotal: total, notPaidBy: [...said], firstTime: firstTime.map(({ id }) => id), ...money.sent,
      });
      showActionSuccess({ message: `Sent to ${bank.name} for ${people(sent ?? payments.length)}` });
      onSent();
      onClose();
    } catch (error: unknown) {
      const { text, isOld } = refusalOf(error, 'No answer came. Look at the list whether these salaries are with the bank, before you pay again.');
      if (isOld || gone.current) { onOld(text); onClose(); } else setProblem(saveProblem(error, ['booksAccountId']));
    }
  }
  return (
    <Modal
      title={`Pay ${people(payments.length)} from the bank`}
      subtitle={`The money leaves your account at ${bank.name}. It cannot be called back from here.`}
      busy={release.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={release.isPending} onClick={onClose} /><Button type="submit" disabled={!(hasSaid && hasChecked && money.isReady)} busy={release.isPending && 'Sending'}>Pay {rupees(total)}</Button></>}
    >
      <DetailList><DetailRow label="Together">{rupees(total)}</DetailRow></DetailList>
      <NotPaidTicks payments={payments} files={files} paidBy={null} said={said} onSay={setSaid} />
      {!hasSaid && <p className="hr-foot text-hr-muted">{SAY_FIRST}</p>}
      {firstTime.length > 0 && (
        <fieldset className="flex flex-col gap-2">
          <legend className="hr-sub font-semibold">Paid to for the first time. Check each account, then tick it.</legend>
          {firstTime.map(({ id, employee, accountNow }) => (
            <Checkbox key={id} showLabel label={`${employee.name}: ${accountNow ? accountText(accountNow) : 'no account'}`} checked={checked.has(id)} onChange={(isOn) => check(id, isOn)} />
          ))}
        </fieldset>
      )}
      <p className="hr-sub text-hr-muted">Each payslip is given out once the bank says that it paid.</p>
      <MoneyAccountField money={money} run={run} label="Paid from" isHidden={!!run.ownerOnly || payments.some((payment) => payment.isHidden)} error={problem.fields.booksAccountId} />
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}
