import { useState } from 'react';
import { HrChoiceField, HrDateField, HrReasonField, HrTextField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrNotOffered, HrNotPaidTicks, HrPaidPeople, HrRunMoneyField } from '@/components/hr/HrPaymentParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { useHrRunMoney } from '@/hooks/use-hr-run-money';
import { useIsThere } from '@/hooks/use-is-there';
import { companyToday } from '@/lib/hr/clock';
import {
  CASH_NOTE, CHANGING, changeProblems, changeRequest, howOf, oneFileOf, paymentProblem, recordedText, RECORDING, recordProblems, recordRequest, REFERENCES, WAYS, type PaidWay,
} from '@/lib/hr/payment-requests';
import { capital, fileName, filesOf, isSaid, ONLY_HR_READS, SAY_FIRST, STEP_WORDS, type PaymentStep } from '@/lib/hr/payment-text';
import { people, rupees } from '@/lib/hr/payroll-format';
import { stepProblem } from '@/lib/hr/run-requests';
import type { FullRun, PaymentFile, RunPayment } from '@/lib/hr/run-types';
import { STILL_SENDING } from '@/lib/hr/save-problem';

/**
 * The windows about payments of an approved run. `payments` and `files` are as they were when the window opened, because that was compared with the
 * bank, and that is sent. A refusal that is about the list goes to the page (`onNotice`), because the list is read again and the window goes.
 */
export type PaymentWindow = {
  run: FullRun;
  files: readonly PaymentFile[];
  /** The step is possible, by the newest list. */
  isOffered: boolean;
  sender: HrSender;
  onNotice: (text: string) => void;
  onClose: () => void;
};

/** What a window does with a refusal: it answers when it has to close, and otherwise throws it on, so that it stands in the window. */
export function usePaymentRefusal(said: Parameters<typeof paymentProblem>[1], onNotice: (text: string) => void) {
  const isThere = useIsThere();
  return (error: unknown): void => {
    const old = paymentProblem(error, said);
    if (old !== null) {
      onNotice(old);
      return;
    }
    // The run has moved on meanwhile and has taken the window with it.
    if (!isThere()) onNotice(stepProblem(error, said));
    throw error;
  };
}

type Recording = { way: PaidWay | ''; date: string; reference: string; said: string[] };

/** Says how these people were paid, and gives out their payslips with it. */
export function HrRecordPaymentSheet({ run, payments, files, isOffered, sender, onNotice, onClose }: PaymentWindow & { payments: readonly RunPayment[] }) {
  const [today] = useState(() => companyToday());
  const oneFile = oneFileOf(payments);
  const form = useHrForm<Recording>({ start: { way: oneFile ? 'FILE' : '', date: today, reference: '', said: [] }, isTakenOnce: true, fields: ['way', 'date', 'reference', 'booksAccountId'], names: { how: 'way' } });
  const refuse = usePaymentRefusal(RECORDING, onNotice);
  const { way, date, said } = form.values;
  const money = useHrRunMoney(run, { how: howOf(way), date });
  const leaving = way ? filesOf(payments, way === 'FILE' ? oneFile : null) : [];
  const hasSaid = isSaid(leaving, said);
  const ways = [...(oneFile ? [{ value: 'FILE' as const, title: `By ${fileName(files, oneFile)}`, body: 'The bank has paid what stands in it.' }] : []), ...WAYS];

  const save = () =>
    form.submit({ ...recordProblems(form.values, today), ...money.account.wrong }, async () => {
      try {
        const sent = await sender.send<{ released?: number } | null>([run.id], recordRequest(run.id, { ...form.values, payments, files: leaving, inBooks: money.sent }));
        if (!sent) return STILL_SENDING;
        showToast(recordedText(payments.length, sent.data?.released));
      } catch (error) {
        refuse(error);
      }
      onClose();
    });

  return (
    <HrFormSheet
      title={`Record the payment of ${people(payments.length)}`}
      subtitle="This records the payment. It does not move money."
      form={form}
      label="Record payment"
      disabled={!isOffered || sender.busy || (way !== '' && !(hasSaid && money.isReady))}
      onSave={() => void save()}
      onClose={onClose}
    >
      <HrPaidPeople payments={payments} />
      {payments.some(({ givesPayslip }) => givesPayslip) ? <HrSheetText>Their payslips are given out with it.</HrSheetText> : null}
      <HrChoiceField<PaidWay> label="How they were paid" choices={ways} {...form.field('way')} />
      <HrNotPaidTicks leaving={leaving} files={files} said={said} onSay={(next) => form.set({ said: next })} />
      {hasSaid ? null : <HrSheetText>{SAY_FIRST}</HrSheetText>}
      {way === 'CASH' ? <HrSheetText tone="info">{CASH_NOTE}</HrSheetText> : null}
      <HrDateField label="Day of the payment" max={today} {...form.field('date')} />
      {way && way !== 'CASH' ? <HrTextField label="Reference" autoCapitalize="none" autoCorrect={false} maxLength={100} hint={REFERENCES[way]} {...form.field('reference')} /> : null}
      <HrRunMoneyField money={money} run={run} label="Paid from" isHidden={run.ownerOnly === true || payments.some(({ isHidden }) => isHidden)} error={form.problem.fields.booksAccountId} />
      <HrNotOffered isOffered={isOffered} />
    </HrFormSheet>
  );
}

/** Holds the salary of one person, lets it go, or says that a payment came back or was a mistake. */
export function HrChangePaymentSheet({ run, payment, step, files, isOffered, sender, onNotice, onClose }: PaymentWindow & { payment: RunPayment; step: PaymentStep }) {
  const { id, employee, amount, how, paidOn, fileId, inBooks, isHidden } = payment;
  const [today] = useState(() => companyToday());
  const form = useHrForm({ start: { reason: '', date: today, said: [] as string[] }, isTakenOnce: true, fields: ['reason', 'date', 'booksAccountId'] });
  const refuse = usePaymentRefusal(CHANGING, onNotice);
  const { reason, date, said } = form.values;
  const { title, text, button, done } = STEP_WORDS[step];
  const isUndo = step === 'CAME_BACK' || step === 'MISTAKE';
  // With an entry the books turn that one round. Without one they have to hear where the money is.
  const money = useHrRunMoney(run, { how, date, isNeeded: step === 'CAME_BACK' && !inBooks });
  const leaving = step === 'hold' ? filesOf([payment]) : [];
  const hasSaid = isSaid(leaving, said);

  const save = () =>
    form.submit({ ...changeProblems({ step, reason, date }, { paidOn: paidOn ?? '', today }), ...money.account.wrong }, async () => {
      try {
        const sent = await sender.send<unknown>([run.id], changeRequest(id, { step, reason, date, files: leaving, booksAccountId: money.account.sent.booksAccountId }));
        if (!sent) return STILL_SENDING;
        showToast(done(employee.name));
      } catch (error) {
        refuse(error);
      }
      onClose();
    });

  return (
    <HrFormSheet
      title={title}
      subtitle={`${employee.name}, ${rupees(amount)}`}
      form={form}
      label={button}
      disabled={!isOffered || sender.busy || !hasSaid || !money.account.isReady}
      onSave={() => void save()}
      onClose={onClose}
    >
      <HrSheetText>{text}</HrSheetText>
      {step === 'MISTAKE' && fileId ? <HrSheetText tone="warning">{`${capital(fileName(files, fileId))} still holds this person. As long as it can be uploaded, the bank can pay from it.`}</HrSheetText> : null}
      <HrNotPaidTicks leaving={leaving} files={files} said={said} onSay={(next) => form.set({ said: next })} />
      {hasSaid ? null : <HrSheetText>{SAY_FIRST}</HrSheetText>}
      {isUndo ? <HrDateField label={step === 'CAME_BACK' ? 'Day on which it came back' : 'Day on which it was noticed'} min={paidOn ?? undefined} max={today} {...form.field('date')} /> : null}
      <HrRunMoneyField money={money} run={run} label="Came to" isHidden={run.ownerOnly === true || isHidden} error={form.problem.fields.booksAccountId} />
      <HrReasonField hint={ONLY_HR_READS} {...form.field('reason')} />
      <HrNotOffered isOffered={isOffered} />
    </HrFormSheet>
  );
}
