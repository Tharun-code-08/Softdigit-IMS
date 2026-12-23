import { ButtonLink, Note } from '../ui/basics';
import { HrIcon } from '../ui/icons';
import { PageHeader } from '../ui/page';
import { DataTable, type Column } from '../ui/table';
import { SettingsTabs } from './shared';

type Role = { name: string; see: boolean; edit: boolean; pay: boolean; run: boolean };

/*
  What the site's roles start with. Pay and bank details are the Owner's; the Owner may give those rights to others, so
  this page has to read the company's own roles before customers see it.
*/
const ROLES: Role[] = [
  { name: 'Owner', see: true, edit: true, pay: true, run: true },
  { name: 'Admin', see: true, edit: true, pay: false, run: false },
  { name: 'Accountant', see: true, edit: false, pay: true, run: false },
  { name: 'Inventory manager', see: true, edit: false, pay: false, run: false },
  { name: 'Sales, Purchase manager, Warehouse staff, Viewer, Employee, Vendor', see: false, edit: false, pay: false, run: false },
];

const permission = (key: 'see' | 'edit' | 'pay' | 'run', header: string, width: number): Column<Role> => ({
  key, header, width,
  cell: (role) => (role[key]
    ? <HrIcon name="check" size={18} aria-label="Yes" className="text-hr-success" />
    : <HrIcon name="minus" size={18} aria-label="No" className="text-hr-muted" />),
});

const COLUMNS: Column<Role>[] = [
  { key: 'name', header: 'Role', cell: (role) => role.name },
  permission('see', 'See employees', 130),
  permission('edit', 'Edit employees', 130),
  permission('pay', 'See pay', 110),
  permission('run', 'Build, approve and pay runs', 200),
];

export function RolesPage() {
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Settings', to: '/hr/settings' }, { label: 'Roles' }]}
        title="Roles"
        subtitle="Who can see and do what in HR and payroll. Roles are edited in the site’s main Settings."
        actions={<ButtonLink look="secondary" icon="settings" to="/settings">Open site settings</ButtonLink>}
      />
      <SettingsTabs />
      <DataTable caption="What each role can do" columns={COLUMNS} rows={ROLES} rowKey={(role) => role.name} />
      <Note icon="info">A tick is a permission the role has. A dash is one it does not have.</Note>
    </>
  );
}
