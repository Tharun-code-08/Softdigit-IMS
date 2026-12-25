import { usePaySetup } from '@/hooks/use-pay-setup';
import { TabLinks } from '../ui/page';

const FIRST = [
  { label: 'Runs', to: '/hr/payroll' },
  { label: 'Pay structures', to: '/hr/payroll/structures' },
];
const COMPONENTS = '/hr/payroll/components';
const TABS = [...FIRST, { label: 'Components', to: COMPONENTS }];
/** For a company with the new payroll. */
const NEW_TABS = [...FIRST, { label: 'Pay parts', to: COMPONENTS }, { label: 'Pay setup', to: '/hr/payroll/setup' }];

export const PayrollTabs = () => <TabLinks label="Payroll" tabs={usePaySetup().data ? NEW_TABS : TABS} />;
