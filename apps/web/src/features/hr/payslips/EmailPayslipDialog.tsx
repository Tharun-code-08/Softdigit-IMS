import { useEmailPayslip, useEmployeePayslips } from '@/hooks/use-payslips';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatMonth } from '../data/dates';
import { Banner, Button, DetailList, DetailRow, EmptyState } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { Loaded } from '../ui/page';

type Props = { payslipId: string; month: string; employee: { id: string; name: string }; onClose: () => void };

/** The address is shown and confirmed first: a payslip in the wrong inbox cannot be taken back. */
export function EmailPayslipDialog({ payslipId, month, employee, onClose }: Props) {
  const payslips = useEmployeePayslips(employee.id);
  const send = useEmailPayslip();
  const to = payslips.data?.email;

  async function submit() {
    if (!to) return;
    try {
      await send.mutateAsync({ payslipId, to });
      showActionSuccess({ message: 'Payslip sent' });
      onClose();
    } catch {
      // The window says it.
    }
  }
  return (
    <Modal
      title="Send the payslip by email"
      subtitle={`${employee.name}, ${formatMonth(month)}`}
      busy={send.isPending}
      onClose={onClose}
      footer={<><CancelButton busy={send.isPending} onClick={onClose} /><Button disabled={!to} busy={send.isPending && 'Sending'} onClick={() => void submit()}>Send</Button></>}
    >
      <Loaded query={payslips}>
        {({ email }) => (email ? (
          <>
            <DetailList><DetailRow label="To">{email}</DetailRow></DetailList>
            <p className="hr-body">Is this the person's own address? The payslip goes there as a PDF. The text of the email has no amount.</p>
          </>
        ) : <EmptyState icon="info" title="No email address" body="There is no email address in the record of this person. Add it first, or download the PDF." />)}
      </Loaded>
      {send.isError && <Banner tone="danger" title="The payslip was not sent" message={getApiErrorMessage(send.error, 'Try again.')} />}
    </Modal>
  );
}
