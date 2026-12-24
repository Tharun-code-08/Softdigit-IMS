import { useHrShops, type CheckInRule, type HrShop } from '@/hooks/use-hr-setup';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatDate } from '../data/dates';
import { EmptyState } from '../ui/basics';
import { RowMenu } from '../ui/dialogs';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { RosterTabs } from './RosterTabs';
import { ShopRulesDrawer } from './ShopRulesDrawer';

const RULE: Record<CheckInRule, string> = { FLAG: 'Allow and flag', REFUSE: 'Refuse' };

export function ShopRulesPage() {
  const shops = useHrShops();
  const canChange = useAuthStore((s) => hasPermission(s.user, 'employee:write'));
  const [edit, setEdit] = useParam('edit');
  const open = (shop: HrShop) => setEdit(shop.id);
  const columns: Column<HrShop>[] = [
    { key: 'name', header: 'Shop', sortBy: (row) => row.name, cell: (row) => row.name },
    { key: 'location', header: 'Location', width: 190, cell: (row) => <span className="text-hr-muted">{row.latitude === null ? 'Not set' : `${row.latitude}, ${row.longitude}`}</span> },
    { key: 'radius', header: 'Radius', width: 90, cell: (row) => `${row.radius} m` },
    { key: 'outside', header: 'Outside the shop', width: 130, cell: (row) => RULE[row.outside] },
    { key: 'none', header: 'No location', width: 130, cell: (row) => RULE[row.noLocation] },
    { key: 'from', header: 'Attendance from', width: 130, cell: (row) => (row.attendanceFrom ? formatDate(row.attendanceFrom) : <span className="text-hr-muted">Not set</span>) },
    ...(canChange ? [{
      key: 'actions', header: <span className="sr-only">Actions</span>, width: 44,
      cell: (row: HrShop) => <RowMenu name={row.name} items={[{ label: 'Edit the rules', icon: 'edit', onSelect: () => open(row) }]} />,
    }] : []),
  ];
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Shifts and roster', to: '/hr/roster' }, { label: 'Shops and check-in rules' }]}
        title="Shops and check-in rules"
        subtitle="Where a check-in counts as “at the shop”, and what the server does when it is not."
      />
      <RosterTabs />
      <Loaded query={shops}>
        {(rows) => {
          const shop = canChange && rows.find((row) => row.id === edit);
          if (!rows.length) return <EmptyState icon="home" title="No shops yet" body="Every active shop of the company is listed here." />;
          return (
            <>
              <DataTable caption="Shops and check-in rules" columns={columns} rows={rows} rowKey={(row) => row.id} onOpen={canChange ? open : undefined} />
              {shop && <ShopRulesDrawer key={shop.id} shop={shop} onClose={() => setEdit(null)} />}
            </>
          );
        }}
      </Loaded>
    </>
  );
}
