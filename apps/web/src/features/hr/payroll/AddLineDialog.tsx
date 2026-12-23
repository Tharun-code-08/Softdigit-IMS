import { useRef, useState } from 'react';
import { useAddPayslipLine, type Payslip, type PayslipLine } from '@/hooks/use-payroll';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { unfinishedInputs } from '../employees/typed-inputs';
import { Button } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { ChoiceCards, TextField } from '../ui/fields';

const KINDS = [{ value: 'DEDUCTION', title: 'Deduction' }, { value: 'EARNING', title: 'Earning' }] as const;

/** Adds an earning or a deduction to one payslip by hand. It stays when the payslips are built again. */
export function AddLineDialog({ payslip, label, onClose }: { payslip: Payslip; label: string; onClose: () => void }) {
  const addLine = useAddPayslipLine();
  const [type, setType] = useState<PayslipLine['type']>('DEDUCTION');
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [errors, setErrors] = useState<{ name?: string; amount?: string }>({});
  const fields = useRef<HTMLDivElement>(null);

  async function submit() {
    const next: typeof errors = {};
    if (!name.trim()) next.name = 'Type a name for the line';
    if (!(Number(amount) > 0)) next.amount = 'Type an amount above 0';
    Object.assign(next, unfinishedInputs(fields.current));
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    try {
      await addLine.mutateAsync({ payslipId: payslip.id, payload: { name: name.trim(), type, amount: Number(amount) } });
      showActionSuccess({ message: 'Line added' });
      onClose();
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not add the line') });
    }
  }

  return (
    <Modal
      title={`Add a line for ${payslip.employee.name}`}
      subtitle={label}
      busy={addLine.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={addLine.isPending} onClick={onClose} /><Button type="submit" busy={addLine.isPending && 'Adding'}>Add line</Button></>}
    >
      <div ref={fields} className="flex flex-col gap-4">
        <ChoiceCards legend="Kind of line" hideLegend columns={2} value={type} onChange={setType} choices={KINDS} />
        <TextField label="Line name" maxLength={100} placeholder={type === 'EARNING' ? 'Bonus' : 'Advance recovery'} value={name} onChange={setName} error={errors.name} />
        <TextField label="Amount" name="amount" type="number" min="0.01" step="0.01" placeholder="0" helper="Rupees." value={amount} onChange={setAmount} error={errors.amount} />
      </div>
    </Modal>
  );
}
