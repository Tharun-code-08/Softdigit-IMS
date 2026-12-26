import { useHasPermission } from '@/hooks/use-hr-permission';
import { TabLinks } from '../ui/page';

const TABS = [
  { label: 'Requests', to: '/hr/leave/requests' },
  { label: 'Calendar', to: '/hr/leave/calendar' },
  { label: 'Balances', to: '/hr/leave/balances' },
  { label: 'Year end', to: '/hr/leave/year-end' },
  { label: 'Leave types', to: '/hr/leave/types' },
];

const PERMISSION = { label: 'Permission', to: '/hr/leave/permission' };

export const LeaveTabs = () => <TabLinks label="Leave" tabs={useHasPermission() ? [...TABS, PERMISSION] : TABS} />;
