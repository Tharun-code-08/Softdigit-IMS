import { useState } from 'react';
import { HrDateField, HrReasonField, HrTextField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrNotOffered, HrNotPaidTicks, HrPaidPeople, HrRunMoneyField } from '@/components/hr/HrPaymentParts';
import { usePaymentRefusal, type PaymentWindow } from '@/components/hr/HrPaymentSheets';
import { HrTick } from '@/components/hr/HrRunParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import { useHrForm } from '@/hooks/use-hr-form';
import { useHrRunMoney } from '@/hooks/use-hr-run-money';
import { firstPaid, SETTLING, sendToBankRequest, settleProblems, settleRequest, TO_BANK, type RunBank, type Settled } from '@/lib/hr/bank-pay';
import { companyToday } from '@/lib/hr/clock';
import { accountText, filesOf, isSaid, ONLY_HR_READS, SAY_FIRST, togetherOf } from '@/lib/hr/payment-text';
import { people, rupees } from '@/lib/hr/payroll-format';
import type { RunPayment } from '@/lib/hr/run-types';
import { STILL_SENDING } from '@/lib/hr/save-problem';

/** The windows about a connected bank. After a lost answer they close too, so that nobody pays twice by pressing again (usePaymentRefusal). */

const accountOf = ({ accountNow }: RunPayment) => (accountNow ? accountText(accountNow) : 'no account');
/** With what is another thing about the account than somebody may think. */
const noteOf = (payment: RunPayment) => [accountOf(payment), payment.other].filter(Boolean).join('\n');

/** Sends these salaries to the company's bank. `payments` and `files` are as they were when the window opened, because that was checked. `bank`: the newest, as an account can be another one by now. */
export function HrPayFromBankSheet({ run, bank, payments, files, isOffered, sender, onNotice, onSent, onClose }: PaymentWindow & { bank: RunBank; payments: readonly RunPayment[]; onSent: () => void }) {
  const [today] = useState(() => companyToday());
  const form = useHrForm<{ said: string[]; checked: string[] }>({ start: { said: [], checked: [] }, isTakenOnce: true, fields: ['booksAccountId'] });
  const refuse = usePaymentRefusal(TO_BANK, onNotice);
  const money = useHrRunMoney(run, { how: 'BANK', date: today });
  const { said, checked } = form.values;
  const leaving = filesOf(payments);
  const newOnes = firstPaid(payments, bank);
  const hasSaid = isSaid(leaving, said);
  const hasChecked = newOnes.every(({ id }) => checked.includes(id));
  const total = rupees(togetherOf(payments));

  async function pay() {
    await form.submit(money.account.wrong, async () => {
      try {
        const sent = await sender.send<{ sent?: number } | null>([run.id], sendToBankRequest(run.id, { payments, files: leaving, checked: newOnes, inBooks: money.sent }));
        if (!sent) return STILL_SENDING;
        showToast(`Sent to ${bank.name} for ${people(sent.data?.sent ?? payments.length)}`);
        onSent();
      } catch (error) {
        refuse(error);
      }
      onClose();
    });
  }

  return (
    <HrFormSheet
      title={`Pay ${people(payments.length)} from the bank`}
      subtitle={`The money leaves your account at ${bank.name}. It cannot be called back from here.`}
      form={form}
      label={`Pay ${total}`}
      disabled={!isOffered || sender.busy || !hasSaid || !hasChecked || !money.isReady}
      onSave={() => void pay()}
      onClose={onClose}
    >
      <HrPaidPeople payments={payments} noteOf={noteOf} />
      <HrNotPaidTicks leaving={leaving} files={files} said={said} onSay={(next) => form.set({ said: next })} />
      {hasSaid ? null : <HrSheetText>{SAY_FIRST}</HrSheetText>}
      {newOnes.length > 0 ? <HrSheetText tone="warning">Paid to for the first time. Check each account, then tick it.</HrSheetText> : null}
      {newOnes.map((payment) => (
        <HrTick key={payment.id} label={`${payment.employee.name}: ${accountOf(payment)}`} isOn={checked.includes(payment.id)} onChange={(isOn) => form.set({ checked: isOn ? [...checked, payment.id] : checked.filter((one) => one !== payment.id) })} />
      ))}
      <HrSheetText>Each payslip is given out once the bank says that it paid.</HrSheetText>
      <HrRunMoneyField money={money} run={run} label="Paid from" isHidden={run.ownerOnly === true || payments.some(({ isHidden }) => isHidden)} error={form.problem.fields.booksAccountId} />
      <HrNotOffered isOffered={isOffered} />
    </HrFormSheet>
  );
}

/** The Owner says what the bank did, when the app cannot find it out. */
export function HrSettleSheet({ run, payment, as, isOffered, sender, onNotice, onClose }: Omit<PaymentWindow, 'files'> & { payment: RunPayment; as: Settled }) {
  const isPaid = as === 'PAID';
  const [today] = useState(() => companyToday());
  const form = useHrForm({ start: { date: today, text: '' }, isTakenOnce: true, names: { reference: 'text', reason: 'text' } });
  const refuse = usePaymentRefusal(SETTLING, onNotice);
  async function save() {
    const said = { as, ...form.values };
    await form.submit(settleProblems(said, today), async () => {
      try {
        const sent = await sender.send<unknown>([run.id], settleRequest(payment.id, said));
        if (!sent) return STILL_SENDING;
        showToast(isPaid ? 'Recorded as paid' : 'Recorded as not paid');
      } catch (error) {
        refuse(error);
      }
      onClose();
    });
  }
  return (
    <HrFormSheet
      title={`${isPaid ? 'The bank paid' : 'The bank did not pay'} ${payment.employee.name}`}
      subtitle={`${rupees(payment.amount)}. Look at your bank statement or the bank's own page first.`}
      form={form}
      label={isPaid ? 'It was paid' : 'It was not paid'}
      danger={!isPaid}
      disabled={!isOffered || sender.busy}
      onSave={() => void save()}
      onClose={onClose}
    >
      {isPaid ? null : <HrSheetText tone="warning">Only if the statement shows no payment. If the bank still pays it and you pay it again by a file or by hand, the person is paid twice.</HrSheetText>}
      <HrDateField label={isPaid ? 'Day of the payment' : 'Day you checked'} max={today} {...form.field('date')} />
      {isPaid
        ? <HrTextField label="Reference" autoCapitalize="none" autoCorrect={false} maxLength={100} hint="The number on the statement. Can stay empty." {...form.field('text')} />
        : <HrReasonField label="How you know" hint={ONLY_HR_READS} {...form.field('text')} />}
      <HrNotOffered isOffered={isOffered} />
    </HrFormSheet>
  );
}
