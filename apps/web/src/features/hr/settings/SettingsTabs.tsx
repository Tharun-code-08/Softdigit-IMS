import { TabLinks } from '../ui/page';

const TABS = [
  { label: 'Company', to: '/hr/settings/company' },
  { label: 'Departments', to: '/hr/settings/departments' },
];

export const SettingsTabs = () => <TabLinks label="Settings" tabs={TABS} />;
