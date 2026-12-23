import { downloadCsv, toCsv, type CsvColumn } from '@/lib/csv';
import { useHr } from '../api/hooks';
import { SelectField, TextField } from '../ui/fields';
import { TabLinks } from '../ui/page';

export const ROSTER_TABS = [
  { label: 'Roster', to: '/hr/roster' },
  { label: 'Shifts', to: '/hr/roster/shifts' },
  { label: 'Holidays', to: '/hr/roster/holidays' },
  { label: 'Shops and check-in rules', to: '/hr/roster/shops' },
];
export const LEAVE_TABS = [
  { label: 'Requests', to: '/hr/leave' },
  { label: 'Calendar', to: '/hr/leave/calendar' },
  { label: 'Leave types', to: '/hr/leave/types' },
  { label: 'Permission', to: '/hr/leave/permission' },
];
export const PAYROLL_TABS = [
  { label: 'Runs', to: '/hr/payroll' },
  { label: 'Pay structures', to: '/hr/payroll/structures' },
  { label: 'Components', to: '/hr/payroll/components' },
];
export const SETTINGS_TABS = [{ label: 'HR parts', to: '/hr/settings' }, { label: 'Roles', to: '/hr/settings/roles' }];

export const RosterTabs = () => <TabLinks label="Shifts and roster" tabs={ROSTER_TABS} />;
export const LeaveTabs = () => <TabLinks label="Leave and permission" tabs={LEAVE_TABS} />;
export const PayrollTabs = () => <TabLinks label="Payroll" tabs={PAYROLL_TABS} />;
export const SettingsTabs = () => <TabLinks label="Settings" tabs={SETTINGS_TABS} />;

export const FIRST_SHOP = 'anna-nagar';

export function ShopField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const shops = useHr('shops');
  return (
    <SelectField label="Shop" hideLabel value={value} onChange={onChange} options={(shops.data ?? []).map((shop) => ({ value: shop.id, label: shop.name }))} className="w-[220px]" />
  );
}

export function SearchBox({ value, onChange, placeholder, className }: { value: string; onChange: (value: string) => void; placeholder: string; className?: string }) {
  return <TextField type="search" label={placeholder} hideLabel leading="search" placeholder={placeholder} value={value} onChange={onChange} className={className} />;
}

export const people = (count: number) => (count === 1 ? 'person' : 'people');

/** Any part of the name, in any case. */
export const matches = (text: string, search: string) => text.toLowerCase().includes(search.trim().toLowerCase());

export function exportCsv<T>(name: string, rows: T[], columns: CsvColumn<T>[]) {
  downloadCsv(`${name}.csv`, toCsv(rows, columns));
}
