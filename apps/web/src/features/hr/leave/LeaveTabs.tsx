import { TabLinks } from '../ui/page';

const TABS = [
  { label: 'Requests', to: '/hr/leave/requests' },
  { label: 'Calendar', to: '/hr/leave/calendar' },
  { label: 'Balances', to: '/hr/leave/balances' },
  { label: 'Leave types', to: '/hr/leave/types' },
];

export const LeaveTabs = () => <TabLinks label="Leave" tabs={TABS} />;
