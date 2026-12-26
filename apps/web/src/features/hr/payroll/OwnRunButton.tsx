import { useNavigate } from 'react-router-dom';
import { useCreatePayrollRun, type ListedRun } from '@/hooks/use-payroll';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { Button, ButtonLink } from '../ui/basics';
import { periodLabel, runPath } from './payroll-format';

/** For the Owner alone: opens the run of a month for the people whose pay they have hidden, or starts it. */
export function OwnRunButton({ month, run, small }: { month: { periodYear: number; periodMonth: number }; run: ListedRun | undefined; small?: boolean }) {
  const navigate = useNavigate();
  const create = useCreatePayrollRun();
  const size = small ? 'small' : 'large';
  if (run) return <ButtonLink look="secondary" size={size} to={runPath(run)}>Open your own run</ButtonLink>;

  async function start() {
    try {
      const { id } = await create.mutateAsync({ ...month, ownerOnly: true });
      showActionSuccess({ message: `Your own run of ${periodLabel(month)} started` });
      navigate(runPath({ ...month, id, ownerOnly: true }));
    } catch (error: unknown) {
      showActionError({ message: getApiErrorMessage(error, 'Could not start the run') });
    }
  }
  return <Button look="secondary" size={size} busy={create.isPending && 'Starting'} onClick={() => void start()}>Start your own run</Button>;
}
