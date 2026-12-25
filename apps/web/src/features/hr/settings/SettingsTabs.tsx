import { useHrSettings } from '@/hooks/use-hr-settings';
import { TabLinks } from '../ui/page';

const TABS = [
  { label: 'Company', to: '/hr/settings/company' },
  { label: 'Departments', to: '/hr/settings/departments' },
];
const LEAVE = { label: 'Leave', to: '/hr/settings/leave' };

/** The server sends the settings of leave only where leave is switched on. */
export function SettingsTabs() {
  const hasLeave = useHrSettings().data?.some(({ key }) => key === 'LEAVE_FROM');
  return <TabLinks label="Settings" tabs={hasLeave ? [...TABS, LEAVE] : TABS} />;
}
