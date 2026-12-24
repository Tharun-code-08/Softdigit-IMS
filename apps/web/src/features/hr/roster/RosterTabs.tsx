import { TabLinks } from '../ui/page';

const TABS = [
  { label: 'Roster', to: '/hr/roster' },
  { label: 'Shifts', to: '/hr/roster/shifts' },
  { label: 'Holidays', to: '/hr/roster/holidays' },
  { label: 'Shops and check-in rules', to: '/hr/roster/shops' },
];

export const RosterTabs = () => <TabLinks label="Shifts and roster" tabs={TABS} />;
