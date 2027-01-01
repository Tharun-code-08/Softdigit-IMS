import { useState } from 'react';
import { DetailField } from '@/components/DetailField';
import { HrActionSheet } from '@/components/hr/HrActionSheet';
import { HrHiddenNumber } from '@/components/hr/HrHiddenNumber';
import { HrSection, HrText } from '@/components/hr/HrParts';
import { Button } from '@/components/ui';
import { useHrSender } from '@/hooks/use-hr-answers';
import { STAFF_CHANGED } from '@/hooks/use-hr-employees';
import type { Employee, HiddenNumberField } from '@/lib/hr/employee-types';

/** PAN, PF, ESI and ID numbers, for the people who may see them. The website's IdNumbersCard. */
export function HrIdNumbers({ employee, canChange }: { employee: Employee; canChange: boolean }) {
  const { id, idProofType, aadhaarLast4, hasFullAadhaar } = employee;
  const hidden = (field: HiddenNumberField, label: string) => <HrHiddenNumber employeeId={id} field={field} label={label} masked={employee[field]} />;
  return (
    <HrSection title="ID numbers">
      {hidden('panNumber', 'PAN')}
      {hidden('uanNumber', 'PF number (UAN)')}
      {hidden('esiNumber', 'ESI number')}
      <DetailField label="Aadhaar, last four digits" value={aadhaarLast4 || 'None'} />
      {hidden('idProofNumber', idProofType ? `Another ID: ${idProofType}` : 'Another ID')}
      <HrText tone="muted">Each time a full number is shown is recorded.</HrText>
      {hasFullAadhaar ? <FullAadhaar employee={employee} canChange={canChange} /> : null}
    </HrSection>
  );
}

/** Whole Aadhaar numbers from before stay until somebody says so: nothing is shortened by itself. */
function FullAadhaar({ employee: { id, name }, canChange }: { employee: Employee; canChange: boolean }) {
  const sender = useHrSender(STAFF_CHANGED);
  const [asking, setAsking] = useState(false);
  return (
    <>
      <HrText>The number of the other ID is a whole Aadhaar number. New ones are saved with their last four digits only.</HrText>
      {canChange ? <Button label="Keep only the last four digits" variant="secondary" size="sm" fullWidth={false} onPress={() => setAsking(true)} /> : null}
      {asking ? (
        <HrActionSheet
          title="Keep only the last four digits?"
          about="This cannot be undone."
          follows={[`The whole Aadhaar number of ${name} is deleted here. Its last four digits stay. A copy can stay in a backup of the server until that backup is replaced.`]}
          label="Keep the last four"
          danger
          done="Only the last four digits are kept"
          busy={sender.busy}
          save={async () => ((await sender.send([id], { path: `/employees/${encodeURIComponent(id)}/aadhaar/keep-last-four` })) ? { problem: null } : null)}
          onClose={() => setAsking(false)}
        />
      ) : null}
    </>
  );
}
