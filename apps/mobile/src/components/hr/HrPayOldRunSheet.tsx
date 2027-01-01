import { useState } from 'react';
import { DetailField } from '@/components/DetailField';
import { HrDateField, HrTextField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrSheetText } from '@/components/hr/HrSheet';
import { showToast } from '@/components/Toast';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { companyToday } from '@/lib/hr/clock';
import { rupees, runInWords } from '@/lib/hr/payroll-format';
import { FIRST_PAYROLL_DAY, payOldProblem, payOldProblems, payOldRequest, type PaidOldRun } from '@/lib/hr/run-requests';
import type { OldRun } from '@/lib/hr/run-types';
import { STILL_SENDING } from '@/lib/hr/save-problem';

/** Records that a run of the payroll of before was paid as a whole. It sends the total that was shown when it opened, because that was compared with the bank. The website's PayRunDialog. */
export function HrPayOldRunSheet({ run, isFresh, sender, onNotice, onClose }: { run: OldRun; isFresh: boolean; sender: HrSender; onNotice: (text: string) => void; onClose: () => void }) {
  const [{ id, netTotal, staff }] = useState(() => ({ id: run.id, netTotal: String(run.netTotal), staff: run.employeeCount ?? run.payslips?.length ?? 0 }));
  const [today] = useState(() => companyToday());
  const form = useHrForm<PaidOldRun>({ start: { reference: '', date: today }, isTakenOnce: true, names: { paymentReference: 'reference', paymentDate: 'date' } });

  const save = () =>
    form.submit(payOldProblems(form.values, today), async () => {
      try {
        const sent = await sender.send<unknown>([id], payOldRequest(id, { ...form.values, netTotal }));
        if (!sent) return STILL_SENDING;
        showToast('Run marked as paid');
      } catch (error) {
        const over = payOldProblem(error, { netTotal });
        if (over === null) throw error;
        onNotice(over);
      }
      onClose();
    });

  return (
    <HrFormSheet
      title={`Pay the ${runInWords(run)}`}
      subtitle={`Use this after the net total of ${rupees(netTotal)} has left the bank.`}
      form={form}
      label="Mark paid"
      disabled={!isFresh || sender.busy}
      onSave={() => void save()}
      onClose={onClose}
    >
      <DetailField label="Staff" value={staff} />
      <DetailField label="Net to pay" value={rupees(netTotal)} />
      <HrTextField label="Bank reference" placeholder="NEFT-2026-12-0117" hint="The transaction or batch number from the bank" autoCapitalize="none" autoCorrect={false} maxLength={100} {...form.field('reference')} />
      <HrDateField label="Payment date" min={FIRST_PAYROLL_DAY} max={today} {...form.field('date')} />
      <HrSheetText tone="info">This records the payment. It does not move money. A paid run is closed for good.</HrSheetText>
    </HrFormSheet>
  );
}
