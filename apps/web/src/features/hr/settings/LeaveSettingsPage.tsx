import { useHrSettings } from '@/hooks/use-hr-settings';
import { useHrCan } from '../door/use-hr-can';
import { Banner, ButtonLink, EmptyState } from '../ui/basics';
import { PageHeader } from '../ui/page';
import { SettingCards } from './CompanyPage';
import { SettingsTabs } from './SettingsTabs';

/** The settings that leave hangs on. The server sends them only where leave is switched on. */
export function LeaveSettingsPage() {
  const { changePeople } = useHrCan();
  const first = useHrSettings().data?.find(({ key }) => key === 'LEAVE_FROM');
  return (
    <>
      <PageHeader crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Settings', to: '/hr/settings/company' }, { label: 'Leave' }]} title="Leave settings" subtitle="When leave starts here, when the leave year starts, what happens when leave is not enough, and who decides about requests. Each change needs a reason, and stands in the change history." />
      <SettingsTabs />
      {!first && <EmptyState icon="sun" title="Leave is not switched on" body="Once it is switched on for your company, you choose here on which day leave starts." action={<ButtonLink to="/hr/settings/company">Open the company settings</ButtonLink>} />}
      {changePeople && first?.now.value === null && <Banner tone="info" title="Look at the leave types first, then set the first day" action={<ButtonLink look="secondary" size="small" to="/hr/leave/types">Open the leave types</ButtonLink>} />}
      <SettingCards group="LEAVE" />
    </>
  );
}
