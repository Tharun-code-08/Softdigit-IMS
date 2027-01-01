import type { ReactNode } from 'react';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HrNotUpToDate } from '@/components/hr/HrParts';
import { EmptyState } from '@/components/ui';
import { usePayRun } from '@/hooks/use-hr-pay-runs';
import { useHrRuns } from '@/hooks/use-hr-payroll';
import { getApiErrorMessage } from '@/lib/api-error';
import { describeError } from '@/lib/errors';
import { MONTH } from '@/lib/hr/address';
import { PAYROLL_PATH } from '@/lib/hr/hr-pages';
import { returnToHrAddress } from '@/lib/hr/open-page';
import type { PayrollRun } from '@/lib/hr/run-types';

type Props = {
  /** A month, which is the monthly run of HR for the Owner too, or the id of a run. */
  address: string;
  isInFront: boolean;
  /** `isFresh`: the run is as the server has it. No step goes by an older one. */
  children: (run: PayrollRun, isFresh: boolean) => ReactNode;
};

const NoRun = ({ title, message }: { title: string; message: string }) => <EmptyState icon="document-text-outline" title={title} message={message} actionLabel="Open payroll" onAction={() => returnToHrAddress(PAYROLL_PATH)} />;

/** The run that an address names, for its page and for one payslip of it. It stands inside HrPayrollGate. */
export function HrRunLoaded({ address, ...rest }: Props) {
  return MONTH.test(address) ? <RunOfMonth key={address} month={address} {...rest} /> : <LoadedRun key={address} id={address} {...rest} />;
}

/** The server knows runs by their id, so the month is looked up in the list first. */
function RunOfMonth({ month, ...rest }: Omit<Props, 'address'> & { month: string }) {
  const runs = useHrRuns('MONTHLY', rest.isInFront);
  if (!runs.data) return runs.isError ? <ErrorState message={getApiErrorMessage(runs.error, 'Could not load the payroll runs.')} onRetry={() => void runs.refetch()} /> : <DetailSkeleton />;
  const run = runs.data.find((one) => one.month === month);
  return run ? <LoadedRun key={run.id} id={run.id} {...rest} /> : <NoRun title="There is no run for this month" message="Start it from the list of runs." />;
}

function LoadedRun({ id, isInFront, children }: Omit<Props, 'address'> & { id: string }) {
  const query = usePayRun(id, isInFront);
  const { data: run, isError, error, refetch } = query;
  const { status } = describeError(error);
  // Also after it was there: what this person may not see any more does not stay on the screen. 400: the address names no id at all.
  if (isError && (status === 400 || status === 404)) return <NoRun title="There is no such run" message="Go on from the list of runs." />;
  if (isError && (!run || status === 403)) return <ErrorState message={getApiErrorMessage(error, 'Could not load the payroll run.')} onRetry={() => void refetch()} />;
  if (!run) return <DetailSkeleton />;
  return (
    <>
      <HrNotUpToDate query={query} />
      {children(run, !isError)}
    </>
  );
}
