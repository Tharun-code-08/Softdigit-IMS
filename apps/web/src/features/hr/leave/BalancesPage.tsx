import { useSearchParams } from 'react-router-dom';
import { useHrShops } from '@/hooks/use-hr-setup';
import { useLeaveBalances, useLeaveTypes, type BalanceRow, type LeaveBalance, type LeaveType } from '@/hooks/use-leave';
import { NotUpToDate } from '../attendance/NotUpToDate';
import { ALL_SHOPS, ShopField, shopIdOf } from '../attendance/ShopField';
import { companyToday } from '../payroll/payroll-format';
import { Banner, Button, ButtonLink, EmptyState, LoadProblem } from '../ui/basics';
import { TextField } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, PersonCell, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { useSearchBox } from '../ui/use-search-box';
import { beforeStartText, daysText, hasBalance } from './leave-text';
import { useLeaveStart } from './LeaveSwitch';
import { LeaveTabs } from './LeaveTabs';
import { PersonLeaveDrawer } from './PersonLeaveDrawer';

/** What everybody has left. The filters and the person who is open stand in the address. */
export function BalancesPage() {
  const { from } = useLeaveStart();
  const [params, setParams] = useSearchParams();
  const [open, year] = [params.get('open'), Number(params.get('year')) || undefined];
  const [shop, setShop] = useParam('shop', ALL_SHOPS);
  const [typed, setTyped, search] = useSearchBox();
  const shops = useHrShops();
  const types = useLeaveTypes();
  const people = useLeaveBalances({ shopId: shopIdOf(shop), search });
  /** Person and year in one step: two changes of the address after each other would lose the first. */
  const show = (employeeId: string | null, nextYear?: number) => setParams((now) => {
    const next = new URLSearchParams(now);
    if (employeeId) next.set('open', employeeId); else next.delete('open');
    if (nextYear) next.set('year', String(nextYear)); else next.delete('year');
    return next;
  });

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Leave' }, { label: 'Balances' }]}
        title="Leave balances"
        subtitle="How many days everybody has left. Open a person to see each line behind the number."
        actions={<ButtonLink look="secondary" icon="download" to="/hr/leave/balances/import">Import opening balances</ButtonLink>}
      />
      <LeaveTabs />
      {companyToday() < from && <Banner tone="info" title={beforeStartText(from)} />}
      <div className="flex flex-wrap items-center gap-4">
        <TextField type="search" label="Search people" hideLabel leading="search" placeholder="Search people" value={typed} onChange={setTyped} className="w-full sm:w-[280px]" />
        <ShopField shops={shops} value={shop} onChange={setShop} />
      </div>
      {shops.isLoadingError && <LoadProblem what="list of shops" error={shops.error} onRetry={() => void shops.refetch()} />}
      <NotUpToDate query={people} />
      <Loaded query={types}>
        {(all) => (
          <>
            <Loaded query={people}>
              {(rows) => (rows.length === 0
                ? <EmptyState icon="people" title="Nobody found" body="Nobody who works here fits this search and shop." action={<Button look="secondary" onClick={() => { setShop(null); setTyped(''); }}>Show everybody</Button>} />
                : (
                  <DataTable caption="Leave balances" columns={columnsOf(all, rows, show)} rows={rows} rowKey={(row) => row.employeeId} onOpen={(row) => show(row.employeeId)}>
                    {people.isFetchNextPageError ? (
                      <LoadProblem what="rest of the list" error={people.error} onRetry={() => void people.fetchNextPage()} />
                    ) : people.hasNextPage && (
                      <div className="flex justify-center border-t border-hr-pressed py-3">
                        <Button look="secondary" size="small" busy={people.isFetchingNextPage && 'Loading'} onClick={() => void people.fetchNextPage()}>Show more people</Button>
                      </div>
                    )}
                  </DataTable>
                ))}
            </Loaded>
            {open && <PersonLeaveDrawer key={open} employeeId={open} types={all} year={year} onYear={(next) => show(open, next)} onClose={() => show(null)} />}
          </>
        )}
      </Loaded>
    </>
  );
}

/** One column for each type whose days are counted; one in the archive only while somebody here still has something of it. */
function columnsOf(types: LeaveType[], rows: BalanceRow[], onOpen: (employeeId: string) => void): Column<BalanceRow>[] {
  const balanceOf = (row: BalanceRow, { id }: LeaveType) => row.balances.find(({ typeId }) => typeId === id);
  return [
    {
      key: 'person',
      header: 'Employee',
      cell: (row) => (
        <>
          <PersonCell name={row.name} sub={`${row.employeeCode}, ${row.shop?.name ?? 'no shop'}`} onOpen={() => onOpen(row.employeeId)} />
          {row.noJoiningDay && <span className="hr-foot mt-1 block text-hr-warning">Joining day missing</span>}
        </>
      ),
    },
    ...types.filter((type) => hasBalance(type.kind) && (!type.archived || rows.some((row) => balanceOf(row, type)))).map((type): Column<BalanceRow> => ({
      key: type.id,
      header: type.shortName,
      width: 130,
      cell: (row) => <Left balance={balanceOf(row, type)} late={type.kind === 'DAY_OFF_OWED' ? row.lateDays : 0} />,
    })),
  ];
}

/** The number, and below it what is worth knowing about it. A dash: the type is not for this person. */
function Left({ balance, late }: { balance: LeaveBalance | undefined; late: number }) {
  if (!balance) return '—';
  return (
    <>
      <span className="font-semibold tabular-nums">{balance.left}</span>
      {!!balance.fromLastYear && <span className="hr-foot block text-hr-muted">{balance.fromLastYear} from last year</span>}
      {balance.comingLeave > 0 && <span className="hr-foot block text-hr-muted">{daysText(balance.comingLeave)} coming</span>}
      {late > 0 && <span className="hr-foot mt-1 block text-hr-warning">{late} late</span>}
    </>
  );
}
