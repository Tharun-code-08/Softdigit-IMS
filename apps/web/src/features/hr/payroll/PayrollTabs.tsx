import { TabLinks } from '../ui/page';

const TABS = [
  { label: 'Runs', to: '/hr/payroll' },
  { label: 'Pay structures', to: '/hr/payroll/structures' },
  { label: 'Components', to: '/hr/payroll/components' },
];

export const PayrollTabs = () => <TabLinks label="Payroll" tabs={TABS} />;
