import { useRef, useState } from 'react';
import { useUpdateSalaryComponent, type SalaryComponent } from '@/hooks/use-payroll';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { formatDate } from '@/pages/accounting/format-date';
import { FIRST_PAYROLL_YEAR, unfinishedInputs, yearProblem } from '../employees/typed-inputs';
import { Banner, Button } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { TextField } from '../ui/fields';
import { employeeCountOf, people } from './payroll-format';

/** Asks for the last day of a component that people still have, then archives it and ends their pay lines. */
export function ArchiveComponentDialog({ component, employeeCount, onClose }: { component: SalaryComponent; employeeCount: number | null; onClose: () => void }) {
  const update = useUpdateSalaryComponent();
  const [lastDay, setLastDay] = useState('');
  const [error, setError] = useState('');
  const [failure, setFailure] = useState('');
  /** Set when pay for this component starts after the chosen day: archiving now would take that pay out. */
  const [refused, setRefused] = useState<{ lastDay: string; employeeCount: number | null } | null>(null);
  const fields = useRef<HTMLDivElement>(null);
  // The question, and the yes to it, are only about the day that was refused.
  const laterLines = refused?.lastDay === lastDay ? refused : null;

  async function submit() {
    const problem = unfinishedInputs(fields.current).lastDay
      || (lastDay ? yearProblem(lastDay, FIRST_PAYROLL_YEAR) : 'Choose the last day it is paid');
    setError(problem);
    setFailure('');
    if (problem) return;
    try {
      await update.mutateAsync({
        id: component.id,
        payload: { isActive: false, lastDay, ...(laterLines ? { confirmLaterLines: true as const } : {}) },
      });
      showActionSuccess({ message: 'Component archived' });
      onClose();
    } catch (err: unknown) {
      if (getApiErrorCode(err) === 'LATER_PAY_LINES') {
        setRefused({ lastDay, employeeCount: employeeCountOf(err) });
        return;
      }
      setFailure(getApiErrorMessage(err, 'Could not archive the component'));
    }
  }

  return (
    <Modal
      title={`Archive ${component.name}`}
      subtitle={employeeCount ? `${people(employeeCount)} still ${employeeCount === 1 ? 'has' : 'have'} it in their pay.` : 'Some people still have it in their pay.'}
      busy={update.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={update.isPending} onClick={onClose} /><Button type="submit" busy={update.isPending && 'Archiving'}>{laterLines ? 'Archive anyway' : 'Archive'}</Button></>}
    >
      <p className="hr-body">It stops for all of them after the last day you choose. Restoring the component later does not bring their pay lines back.</p>
      <div ref={fields}><TextField label="Last day it is paid" required name="lastDay" type="date" value={lastDay} onChange={setLastDay} error={error} /></div>
      {laterLines && (
        <div data-testid="later-pay-lines">
          <Banner
            tone="danger"
            title={`${laterLines.employeeCount ? people(laterLines.employeeCount) : 'Some people'} ${laterLines.employeeCount === 1 ? 'has' : 'have'} an amount for it that starts after ${formatDate(lastDay)}.`}
            message="If you archive it now, those amounts are taken out and never paid. To keep them, choose a later last day."
          />
        </div>
      )}
      {failure && <Banner tone="danger" title={failure} />}
    </Modal>
  );
}
