import { useState } from 'react';
import { useKeepLastFour, type Employee, type HiddenNumberField } from '@/hooks/use-employees';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { Button, Note } from '../ui/basics';
import { Confirm } from '../ui/dialogs';
import { Details } from './Details';
import { HiddenNumber } from './HiddenNumber';

/** PAN, PF, ESI and ID numbers, for the people who may see them. */
export function IdNumbersCard({ employee, canChange }: { employee: Employee; canChange: boolean }) {
  const { idProofType } = employee;
  const hidden = (field: HiddenNumberField, what: string) => <HiddenNumber employeeId={employee.id} field={field} masked={employee[field]} what={what} />;
  return (
    <Details title="ID numbers" rows={[
      ['PAN', hidden('panNumber', 'PAN')],
      ['PF number (UAN)', hidden('uanNumber', 'PF number')],
      ['ESI number', hidden('esiNumber', 'ESI number')],
      ['Aadhaar, last four digits', employee.aadhaarLast4],
      [idProofType ? `Another ID: ${idProofType}` : 'Another ID', hidden('idProofNumber', idProofType || 'other ID')],
    ]}>
      {employee.hasFullAadhaar && <FullAadhaar employee={employee} canChange={canChange} />}
    </Details>
  );
}

/** Whole Aadhaar numbers from before stay until somebody says so: nothing is shortened by itself. */
function FullAadhaar({ employee, canChange }: { employee: Employee; canChange: boolean }) {
  const [asking, setAsking] = useState(false);
  const keepLastFour = useKeepLastFour(employee.id);

  async function shorten() {
    try {
      await keepLastFour.mutateAsync();
      showActionSuccess({ message: 'Only the last four digits are kept' });
      setAsking(false);
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'The number was not shortened') });
    }
  }

  return (
    <div className="flex flex-col items-start gap-3 border-t border-hr-pressed px-4 py-3">
      <Note icon="info">The number of the other ID is a whole Aadhaar number. New ones are saved with their last four digits only.</Note>
      {canChange && <Button look="secondary" size="small" onClick={() => setAsking(true)}>Keep only the last four digits</Button>}
      {asking && (
        <Confirm
          title="Keep only the last four digits?"
          subtitle="This cannot be undone."
          confirmLabel="Keep the last four"
          busyLabel="Saving"
          danger
          busy={keepLastFour.isPending}
          onClose={() => setAsking(false)}
          onConfirm={() => void shorten()}
        >
          <p className="hr-body">The whole Aadhaar number of {employee.name} is deleted here. Its last four digits stay. A copy can stay in a backup of the server until that backup is replaced.</p>
        </Confirm>
      )}
    </div>
  );
}
