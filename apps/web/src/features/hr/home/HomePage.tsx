import { Navigate } from 'react-router-dom';
import { useApprovalCounts } from '@/hooks/use-hr-approvals';
import { FRESH, useHrHome, useHrToday, type HrHome } from '@/hooks/use-hr-home';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { timeOn } from '../attendance/clock';
import { NotUpToDate } from '../attendance/NotUpToDate';
import { formatLongDay } from '../data/dates';
import { FROM_HR } from '../employees/form-link';
import { Banner, ButtonLink, LoadProblem, TextLink } from '../ui/basics';
import { Loaded, PageHeader } from '../ui/page';
import { HrBlocks } from './HrBlocks';
import { greeting, missingText } from './home-text';
import { OwnerBlocks } from './OwnerBlocks';
import { Today } from './Today';

const NONE = { total: 0, forOwner: 0 };

/** `/hr`: Home, or a redirect to Payroll or Employees for somebody the server does not show it to. */
export function HomePage() {
  const user = useAuthStore((s) => s.user);
  const mayAsk = hasPermission(user, 'employee:read');
  const home = useHrHome(mayAsk);
  const firstPage = <Navigate to={hasPermission(user, 'payroll:read') ? '/hr/payroll' : '/hr/employees'} replace />;
  if (!mayAsk) return firstPage;
  return (
    <Loaded query={home}>
      {(data) => {
        if (data === 'OFF') return <Navigate to="/hr/employees" replace />;
        if (data === 'READ_ONLY' || !data.people) return firstPage;
        return <Home home={data} query={home} name={user?.name ?? ''} />;
      }}
    </Loaded>
  );
}

function Home({ home, query, name }: { home: HrHome; query: ReturnType<typeof useHrHome>; name: string }) {
  const today = useHrToday(home.attendance);
  const approvals = useApprovalCounts({ enabled: home.attendance, options: FRESH });
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Home' }]}
        title={greeting(name, timeOn(home.date, home.at))}
        subtitle={formatLongDay(home.date)}
        actions={<ButtonLink icon="plus" to="/hr/employees/new" state={FROM_HR}>Add employee</ButtonLink>}
      />
      <NotUpToDate query={query.isRefetchError || !home.attendance ? query : today} />
      {home.owner && <div className="hr-columns"><OwnerBlocks owner={home.owner} approvals={home.attendance ? approvals.data : NONE} /></div>}
      {home.attendance && today.isPending && <div role="status" aria-label="Loading the numbers of today" className="h-64 animate-pulse rounded-hr-card bg-hr-subtle" />}
      {home.attendance && today.data && <Today today={today.data} />}
      {home.attendance && today.isError && <LoadProblem what="numbers of today" error={today.error} onRetry={() => void today.refetch()} />}
      {home.setup && (
        <Banner tone="warning" title={missingText(home.setup.missing)} action={<TextLink to="/hr/setup?show=Still+open">Open the list</TextLink>} />
      )}
      <div className="hr-columns"><HrBlocks home={home} approvals={approvals} /></div>
    </>
  );
}
