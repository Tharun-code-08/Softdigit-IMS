import { ButtonLink, Note } from '../ui/basics';
import { HrIcon } from '../ui/icons';
import { PageHeader } from '../ui/page';
import { DataTable, type Column } from '../ui/table';
import { SettingsTabs } from './shared';

type Role = { name: string; see: boolean; edit: boolean; approve: boolean; pay: boolean };

/* The site's seeded roles. Read only here: roles are edited in the site's main Settings. */
const ROLES: Role[] = [
  { name: 'Owner', see: true, edit: true, approve: true, pay: true },
  { name: 'Admin', see: true, edit: true, approve: true, pay: true },
  { name: 'Accountant', see: true, edit: false, approve: true, pay: true },
  { name: 'Inventory manager', see: true, edit: false, approve: false, pay: false },
  { name: 'Sales, Purchase manager, Warehouse staff, Viewer, Employee, Vendor', see: false, edit: false, approve: false, pay: false },
];

const permission = (key: 'see' | 'edit' | 'approve' | 'pay', header: string, width: number): Column<Role> => ({
  key, header, width,
  cell: (role) => (role[key]
    ? <HrIcon name="check" size={18} aria-label="Yes" className="text-hr-success" />
    : <HrIcon name="minus" size={18} aria-label="No" className="text-hr-muted" />),
});

const COLUMNS: Column<Role>[] = [
  { key: 'name', header: 'Role', cell: (role) => role.name },
  permission('see', 'See employees and payroll', 190),
  permission('edit', 'Edit employees, build runs', 190),
  permission('approve', 'Approve a run', 130),
  permission('pay', 'Pay a run', 110),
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
