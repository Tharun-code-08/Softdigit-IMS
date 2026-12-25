import { Outlet, useOutletContext } from 'react-router-dom';
import { useLeaveAvailable } from '@/hooks/use-leave';
import { ButtonLink, EmptyState } from '../ui/basics';
import { Loaded, PageHeader } from '../ui/page';
import { LeaveTabs } from './LeaveTabs';

const HEADER = <PageHeader crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Leave' }]} title="Leave" />;

/** The pages of leave, or that it is not switched on. SoftDigit sets the switch. */
export function LeaveSwitch() {
  const leave = useLeaveAvailable(true);
  if (leave.data?.available) return <Outlet />;
  return (
    <>
      {HEADER}
      <Loaded query={leave}>
        {() => <EmptyState icon="sun" title="Leave is not switched on" body="Once it is switched on for your company, you record leave here, and see who is away and what everybody has left." action={<ButtonLink to="/hr/employees">Open employees</ButtonLink>} />}
      </Loaded>
    </>
  );
}

type LeaveStart = { from: string; yearStart: number };
/** The first day of leave and the month with which the leave year starts, for the pages inside LeaveStarted. */
export const useLeaveStart = () => useOutletContext<LeaveStart>();

/** Nobody has a balance before leave has a first day. The leave types come first, so their page opens without it. */
export function LeaveStarted() {
  const { from = null, yearStart = 1 } = useLeaveAvailable(true).data ?? {};
  if (from) return <Outlet context={{ from, yearStart } satisfies LeaveStart} />;
  return (
    <>
      {HEADER}
      <LeaveTabs />
      <EmptyState icon="sun" title="Leave has no first day yet" body="Look at the leave types, then set the first day." action={<ButtonLink to="/hr/settings/leave">Set the first day</ButtonLink>} />
    </>
  );
}
