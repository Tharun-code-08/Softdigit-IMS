import { TabLinks } from '../ui/page';

const LEAVE_TABS = [
  { label: 'Requests', to: '/hr/leave/requests' },
  { label: 'Calendar', to: '/hr/leave/calendar' },
  { label: 'Permission', to: '/hr/leave/permission' },
];

export const LeaveTabs = () => <TabLinks label="Leave and permission" tabs={LEAVE_TABS} />;
