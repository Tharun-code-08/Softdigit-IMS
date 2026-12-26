import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useHasPermission, usePermissionMonth, type PermissionRow } from '@/hooks/use-hr-permission';
import { useHrSettings } from '@/hooks/use-hr-settings';
import { useHrShops } from '@/hooks/use-hr-setup';
import { anyMonthIn } from '../attendance/clock';
import { NotUpToDate } from '../attendance/NotUpToDate';
import { ALL_SHOPS, ShopField, shopIdOf } from '../attendance/ShopField';
import { addMonths, formatDayShort, formatMonth } from '../data/dates';
import { STATUS_WORD } from '../leave/leave-text';
import { LeaveTabs } from '../leave/LeaveTabs';
import { companyToday } from '../payroll/payroll-format';
import { Button, ButtonLink, EmptyState, LoadProblem } from '../ui/basics';
import { DateField } from '../ui/fields';
import { Loaded, PageHeader, Stepped } from '../ui/page';
import { DataTable, PersonCell, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { PermissionDrawer } from './PermissionDrawer';
import { RecordPermissionDialog } from './PermissionDialogs';
import { permissionText } from './permission-text';

/** Short time off inside a shift: a month, how many everybody has used, and what they asked for. */
export function PermissionPage() {
  const settings = useHrSettings();
  const hasPermission = useHasPermission();
  const header = { crumbs: [{ label: 'HR', to: '/hr' }, { label: 'Leave', to: '/hr/leave/requests' }, { label: 'Permission' }], title: 'Permission' };
  if (hasPermission) return <Month header={header} />;
  return (
    <>
      <PageHeader {...header} />
      <LeaveTabs />
      <Loaded query={settings}>
        {() => <EmptyState icon="clock" title="Permission is not switched on" body="Once it is switched on for your company, people ask here for time off inside a shift." action={<ButtonLink to="/hr/leave/requests">Open leave</ButtonLink>} />}
      </Loaded>
    </>
  );
}

function Month({ header }: { header: { crumbs: { label: string; to?: string }[]; title: string } }) {
  const today = companyToday();
  const [params] = useSearchParams();
  const [, setMonth] = useParam('month');
  const month = anyMonthIn(params.get('month') ?? '', today);
  const [shop, setShop] = useParam('shop', ALL_SHOPS);
  const [open, setOpen] = useParam('open');
  const [recording, setRecording] = useState(false);
  const shops = useHrShops();
  const people = usePermissionMonth({ month, shopId: shopIdOf(shop) });
  const limits = useHrSettings().data?.find(({ key }) => key === 'PERMISSION_LIMITS')?.now.text;
  // While a year is typed the box already gives months like 0002-01.
  const goTo = (next: string) => { if (/^20\d\d-/.test(next)) setMonth(next); };

  const columns: Column<PermissionRow>[] = [
    { key: 'name', header: 'Name', width: 220, cell: (row) => <PersonCell name={row.name} sub={row.shop?.name ?? 'No shop'} /> },
    { key: 'used', header: 'Used', width: 90, cell: ({ used }) => used },
    { key: 'left', header: 'Left', width: 90, cell: ({ left }) => left },
    {
      key: 'requests', header: 'Requests',
      cell: ({ name, requests }) => (requests.length === 0 ? <span className="text-hr-muted">None</span> : (
        <ul className="flex flex-col gap-1">
          {requests.map((one) => (
            <li key={one.id}>
              <button type="button" className="rounded text-left text-hr-accent hover:underline" aria-label={`Open ${name}, ${formatDayShort(one.date)}, ${one.from} to ${one.to}`} onClick={() => setOpen(one.id)}>
                {formatDayShort(one.date)}, {one.from} to {one.to}
              </button>
              <span className="text-hr-muted">: {one.status === 'APPROVED' ? permissionText(one.count) : STATUS_WORD[one.status]}</span>
            </li>
          ))}
        </ul>
      )),
    },
  ];

  return (
    <>
      <PageHeader {...header} subtitle={`${formatMonth(month)}. Time off inside a shift.${limits ? ` ${limits}.` : ''} What is above that is unpaid.`} actions={<Button icon="plus" onClick={() => setRecording(true)}>Record permission</Button>} />
      <LeaveTabs />
      <div className="flex flex-wrap items-center gap-2">
        <Stepped what="month" onPrevious={() => goTo(addMonths(month, -1))} onNext={() => goTo(addMonths(month, 1))}>
          <DateField kind="month" label="Month" hideLabel value={month} onChange={goTo} className="w-[220px]" />
        </Stepped>
        <ShopField shops={shops} value={shop} onChange={setShop} />
        <ButtonLink look="secondary" to="/hr/settings/leave">Change the limits</ButtonLink>
      </div>
      {shops.isLoadingError && <LoadProblem what="list of shops" error={shops.error} onRetry={() => void shops.refetch()} />}
      <NotUpToDate query={people} />
      <Loaded query={people}>
        {(rows) => (rows.length === 0 ? <EmptyState icon="people" title="Nobody works here in this month" body="Choose another month or another shop." /> : (
          <>
            <DataTable caption={`Permission in ${formatMonth(month)}`} columns={columns} rows={rows} rowKey={(row) => row.employeeId} />
            {people.isFetchNextPageError ? <LoadProblem what="rest of the list" error={people.error} onRetry={() => void people.fetchNextPage()} /> : people.hasNextPage && (
              <div className="flex justify-center"><Button look="secondary" size="small" busy={people.isFetchingNextPage && 'Loading'} onClick={() => void people.fetchNextPage()}>Show more people</Button></div>
            )}
          </>
        ))}
      </Loaded>
      {open && <PermissionDrawer key={open} id={open} onClose={() => setOpen(null)} />}
      {recording && <RecordPermissionDialog onClose={() => setRecording(false)} />}
    </>
  );
}
