import { downloadCsv, toCsv, type CsvColumn } from '@/lib/csv';
import { TextField } from '../ui/fields';
import { TabLinks } from '../ui/page';

export const LEAVE_TABS = [
  { label: 'Requests', to: '/hr/leave' },
  { label: 'Calendar', to: '/hr/leave/calendar' },
  { label: 'Leave types', to: '/hr/leave/types' },
  { label: 'Permission', to: '/hr/leave/permission' },
];
export const SETTINGS_TABS = [{ label: 'HR parts', to: '/hr/settings' }, { label: 'Roles', to: '/hr/settings/roles' }];

export const LeaveTabs = () => <TabLinks label="Leave and permission" tabs={LEAVE_TABS} />;
export const SettingsTabs = () => <TabLinks label="Settings" tabs={SETTINGS_TABS} />;

export function SearchBox({ value, onChange, placeholder, className }: { value: string; onChange: (value: string) => void; placeholder: string; className?: string }) {
  return <TextField type="search" label={placeholder} hideLabel leading="search" placeholder={placeholder} value={value} onChange={onChange} className={className} />;
}

export const people = (count: number) => (count === 1 ? 'person' : 'people');

/** Any part of the name, in any case. */
export const matches = (text: string, search: string) => text.toLowerCase().includes(search.trim().toLowerCase());

export function exportCsv<T>(name: string, rows: T[], columns: CsvColumn<T>[]) {
  downloadCsv(`${name}.csv`, toCsv(rows, columns));
}
