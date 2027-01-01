import { useState } from 'react';
import { HrActionSheet } from '@/components/hr/HrActionSheet';
import { HrTakeBackLastDaySheet } from '@/components/hr/HrJobSheets';
import { HrButtons } from '@/components/hr/HrParts';
import { HrRefusalSheet } from '@/components/hr/HrRefusalSheet';
import { HrWhatHappens } from '@/components/hr/HrWhatHappens';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import { useHrSender } from '@/hooks/use-hr-answers';
import { STAFF_CHANGED } from '@/hooks/use-hr-employees';
import { useHrRefusals } from '@/hooks/use-hr-refusals';
import { describeError } from '@/lib/errors';
import { companyToday } from '@/lib/hr/clock';
import { archiveText, clearLastDayText, restoreBody } from '@/lib/hr/employee-record';
import type { Employee } from '@/lib/hr/employee-types';
import { archiveEffects } from '@/lib/hr/job-text';
import type { EmployeeJob } from '@/lib/hr/job-types';
import type { StaffLoginState } from '@/lib/hr/login-types';
import { saveProblem } from '@/lib/hr/save-problem';

/**
 * Archives or restores a record. A last working day of today or before has to go before a restore: with job histories that is
 * taking back the last day, with its reason. The website's ArchiveButton.
 */
export function HrArchive({ employee, job, login }: { employee: Employee; job: EmployeeJob | null | undefined; login: StaffLoginState | undefined }) {
  const { id, name, isActive, status } = employee;
  const sender = useHrSender(STAFF_CHANGED);
  const { refusal, refuse, next } = useHrRefusals('Employees');
  const [asking, setAsking] = useState<'ARCHIVE' | 'CLEAR_LAST_DAY' | null>(null);
  const [restoring, setRestoring] = useState(false);
  const close = () => setAsking(null);
  const save = async (body: object) => ((await sender.send([id], { method: 'PATCH', path: `/employees/${encodeURIComponent(id)}`, body })) ? { problem: null } : null);

  async function restore() {
    setRestoring(true);
    try {
      if (await save(restoreBody(employee, false))) showToast('Employee restored');
    } catch (error) {
      if (describeError(error).code === 'LAST_DAY_IN_PAST') setAsking('CLEAR_LAST_DAY');
      else refuse(name, saveProblem(error).window);
    } finally {
      setRestoring(false);
    }
  }

  return (
    <>
      <HrButtons>
        {isActive
          ? <Button label="Archive this record" icon="archive-outline" variant="secondary" size="sm" fullWidth={false} disabled={sender.busy} onPress={() => setAsking('ARCHIVE')} />
          : <Button label="Restore this record" icon="arrow-undo-outline" variant="secondary" size="sm" fullWidth={false} loading={restoring} disabled={sender.busy} onPress={() => void restore()} />}
      </HrButtons>
      {asking === 'ARCHIVE' ? (
        <HrActionSheet title={`Archive ${name}?`} about={employee.employeeCode} follows={[archiveText(employee)]} label="Archive" danger done="Employee archived" busy={sender.busy} save={() => save({ isActive: false })} onClose={close}>
          {job && status !== 'EXITED' ? <HrWhatHappens effects={archiveEffects({ name, today: companyToday(), job, login })} /> : null}
        </HrActionSheet>
      ) : null}
      {asking === 'CLEAR_LAST_DAY' && job ? <HrTakeBackLastDaySheet person={employee} job={job} sender={sender} onClose={close} /> : null}
      {asking === 'CLEAR_LAST_DAY' && !job ? (
        <HrActionSheet title={`Clear the last working day of ${name}?`} about={employee.employeeCode} follows={[clearLastDayText(employee)]} label="Clear it and restore" done="Employee restored" busy={sender.busy} save={() => save(restoreBody(employee, true))} onClose={close} />
      ) : null}
      {refusal && !asking ? <HrRefusalSheet refusal={refusal} onClose={next} /> : null}
    </>
  );
}
