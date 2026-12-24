import { useState } from 'react';
import { useUpdateSalaryComponent, type SalaryComponent } from '@/hooks/use-payroll';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { Banner, Button } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { TextField } from '../ui/fields';

/** Changes the name of a component. Its code stays, because old payslips are found by it. */
export function RenameComponentDialog({ component, onClose }: { component: SalaryComponent; onClose: () => void }) {
  const update = useUpdateSalaryComponent();
  const [name, setName] = useState(component.name);
  const [error, setError] = useState('');
  const [failure, setFailure] = useState('');

  async function submit() {
    const typed = name.trim();
    setError(typed ? '' : 'Type a name');
    setFailure('');
    if (!typed) return;
    if (typed === component.name) return onClose();
    try {
      await update.mutateAsync({ id: component.id, payload: { name: typed } });
      showActionSuccess({ message: 'Component renamed' });
      onClose();
    } catch (err: unknown) {
      setFailure(getApiErrorMessage(err, 'Could not rename the component'));
    }
  }

  return (
    <Modal
      title={`Rename ${component.name}`}
      subtitle={`Code ${component.code}. The code stays the same.`}
      busy={update.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={update.isPending} onClick={onClose} /><Button type="submit" busy={update.isPending && 'Saving'}>Save</Button></>}
    >
      <TextField label="Name" helper="Up to 100 characters." maxLength={100} value={name} onChange={(value) => { setName(value); setError(''); }} error={error} />
      <p className="hr-body">Payslips that are already built keep the old name. A draft run takes the new one when its payslips are built again.</p>
      {failure && <Banner tone="danger" title={failure} />}
    </Modal>
  );
}
