import { useCovers } from '@/hooks/use-employee-pay';
import { useChangesWait } from '@/hooks/use-hr-settings';
import { usePayChanges } from '@/hooks/use-pay-changes';
import { usePaySetup } from '@/hooks/use-pay-setup';
import { isOwnerUser } from '@/lib/roles';
import { useAuthStore } from '@/store/authStore';
import { useIsOwnerOrHr } from '../door/use-hr-can';
import { TabLinks } from '../ui/page';
import { useAskedMonth } from './use-asked-month';

const RUNS = { label: 'Runs', to: '/hr/payroll' };
const COMPONENTS = '/hr/payroll/components';
const TABS = [RUNS, { label: 'Pay structures', to: '/hr/payroll/structures' }, { label: 'Components', to: COMPONENTS }];

export function PayrollTabs() {
  const setup = usePaySetup().data;
  return setup ? <NewTabs firstMonth={setup.firstMonth} /> : <TabLinks label="Payroll" tabs={TABS} />;
}

/** For a company with the new payroll. The Owner and HR see how many people wait for a decision about PF, ESI or professional tax, and the Owner alone what waits for a yes. */
function NewTabs({ firstMonth }: { firstMonth: string | null }) {
  const { asked: month } = useAskedMonth(firstMonth);
  const open = useCovers({ month, onlyOpen: true }, useIsOwnerOrHr()).data?.open;
  const isOwner = useAuthStore((s) => isOwnerUser(s.user));
  const waiting = usePayChanges(isOwner).data?.length ?? 0;
  const changesWait = useChangesWait(isOwner);
  return (
    <TabLinks
      label="Payroll"
      tabs={[
        RUNS,
        { label: 'Advances', to: '/hr/advances' },
        ...(isOwner && (changesWait || waiting > 0) ? [{ label: waiting ? `Waiting for you (${waiting})` : 'Waiting for you', to: '/hr/payroll/changes' }] : []),
        { label: open ? `PF, ESI and tax (${open})` : 'PF, ESI and tax', to: coversPath(month, !!open) },
        { label: 'Registers and dues', to: '/hr/statutory' },
        { label: 'Reports', to: '/hr/reports/salary-register' },
        { label: 'Pay parts', to: COMPONENTS },
        { label: 'Pay setup', to: '/hr/payroll/setup' },
      ]}
    />
  );
}

function coversPath(month: string, onlyOpen: boolean): string {
  const query = new URLSearchParams({ ...(month && { month }), ...(onlyOpen && { show: 'open' }) }).toString();
  return `/hr/payroll/covers${query && `?${query}`}`;
}
