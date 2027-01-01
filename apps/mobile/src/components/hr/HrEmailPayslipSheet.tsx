import { DetailField } from '@/components/DetailField';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { StaleNotice } from '@/components/StaleNotice';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useEmployeePayslips } from '@/hooks/use-hr-payslips';
import { useHrWindow } from '@/hooks/use-hr-window';
import { formatMonth } from '@/lib/hr/dates';
import { PAYROLL_CHANGES } from '@/lib/hr/hr-keys';
import { EMAIL_WORDS } from '@/lib/hr/payslip-text';
import { STILL_SENDING } from '@/lib/hr/save-problem';

type Props = { payslipId: string; month: string; employee: { id: string; name: string }; onClose: () => void };

/** Sends a released payslip by email. The address is shown and confirmed first: a payslip in the wrong inbox cannot be taken back. The website's EmailPayslipDialog. */
export function HrEmailPayslipSheet({ payslipId, month, employee, onClose }: Props) {
  const payslips = useEmployeePayslips(employee.id);
  const sender = useHrSender(PAYROLL_CHANGES);
  const { problem, sending, submit } = useHrWindow([], { noAnswer: EMAIL_WORDS.noAnswer });
  const to = payslips.data?.email ?? null;

  const send = () =>
    submit({}, async () => {
      // The address on the screen goes with it: the server sends nothing when the record has another one by now.
      const sent = await sender.send<unknown>([payslipId], { path: `/payroll/payslips/${encodeURIComponent(payslipId)}/email`, body: { to } });
      if (!sent) return STILL_SENDING;
      showToast(EMAIL_WORDS.done);
      onClose();
    });

  return (
    <HrSheet
      title={EMAIL_WORDS.title}
      subtitle={`${employee.name}, ${formatMonth(month)}`}
      busy={sending}
      endIsNew={problem.window}
      onClose={onClose}
      footer={
        <>
          <Button label="Go back" variant="secondary" size="sm" disabled={sending} onPress={onClose} />
          <Button label="Send" size="sm" loading={sending} disabled={!to} onPress={() => void send()} />
        </>
      }
    >
      {payslips.data === undefined ? (
        payslips.isError ? <StaleNotice message="Could not load the email address." onRetry={() => void payslips.refetch()} /> : <DetailSkeleton />
      ) : to ? (
        <>
          <DetailField label="To" value={to} />
          <HrSheetText>{EMAIL_WORDS.ask}</HrSheetText>
        </>
      ) : <HrSheetText tone="warning">{EMAIL_WORDS.noAddress}</HrSheetText>}
      {problem.window ? <HrSheetText tone="problem">{problem.window}</HrSheetText> : null}
    </HrSheet>
  );
}
