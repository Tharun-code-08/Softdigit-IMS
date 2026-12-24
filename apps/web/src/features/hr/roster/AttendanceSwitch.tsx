import type { ReactNode } from 'react';
import { Outlet } from 'react-router-dom';
import { useHrSetupAvailable } from '@/hooks/use-hr-setup';
import { ButtonLink, EmptyState } from '../ui/basics';
import { Loaded, PageHeader } from '../ui/page';
import { RosterTabs } from './RosterTabs';

/** Shows the pages inside it only when attendance is switched on for the company. */
export function AttendanceSwitch({ title = 'Shifts and roster', tabs = <RosterTabs /> }: { title?: string; tabs?: ReactNode }) {
  const available = useHrSetupAvailable(true);
  if (available.data) return <Outlet />;
  return (
    <>
      <PageHeader crumbs={[{ label: 'HR', to: '/hr' }, { label: title }]} title={title} />
      {tabs}
      <Loaded query={available}>
        {() => (
          <EmptyState
            icon="clock"
            title="Attendance is not switched on"
            body="Check-ins, the roster, shifts, holidays and check-in rules can be used once attendance is switched on for your company."
            action={<ButtonLink to="/hr/employees">Open employees</ButtonLink>}
          />
        )}
      </Loaded>
    </>
  );
}
