import { useHrShops } from '@/hooks/use-hr-setup';
import { useAway, type AwayPerson } from '@/hooks/use-leave-requests';
import { NO_SHOP } from '@/hooks/use-roster';
import { NotUpToDate } from '../attendance/NotUpToDate';
import { ALL_SHOPS, ShopField, shopIdOf } from '../attendance/ShopField';
import { addDays, formatLongDay } from '../data/dates';
import { companyToday } from '../payroll/payroll-format';
import { Button, EmptyState, LoadProblem } from '../ui/basics';
import { DateField } from '../ui/fields';
import { Loaded, PageHeader, Stepped } from '../ui/page';
import { DataTable, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { withHalf } from './leave-text';

const WHY = { LEAVE: 'Leave', HOLIDAY: 'Holiday', OFF: 'Day off' } as const;
const COLUMNS: Column<AwayPerson>[] = [
  { key: 'name', header: 'Name', cell: ({ name }) => <span className="hr-sub-strong break-words">{name}</span> },
  { key: 'designation', header: 'Designation', width: 220, cell: ({ designation }) => designation ?? '—' },
  { key: 'why', header: 'Away', width: 180, cell: ({ why, part }) => withHalf(WHY[why], part) },
];
const isDay = (text: string) => /^20\d\d-\d\d-\d\d$/.test(text) && !Number.isNaN(Date.parse(text));

/** A list for the wall of a shop. It never says which leave somebody has. */
export function AwayPage() {
  const today = companyToday();
  const [asked, setDate] = useParam('date');
  const date = isDay(asked) ? asked : today;
  const [shop, setShop] = useParam('shop', ALL_SHOPS);
  const shops = useHrShops();
  const away = useAway({ date, shopId: shopIdOf(shop) });
  // While a year is typed the box already gives days like 0002-01-01.
  const goTo = (day: string) => { if (isDay(day)) setDate(day); };
  const place = shop === ALL_SHOPS ? 'all shops' : shop === NO_SHOP ? 'people without a shop' : away.data?.shop?.name;

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Leave calendar', to: '/hr/leave/calendar' }, { label: 'Who is away' }]}
        title="Who is away"
        subtitle={[formatLongDay(date), place].filter(Boolean).join(', ')}
        actions={<div className="print:hidden"><Button look="secondary" icon="file" disabled={!away.data?.people.length} onClick={() => window.print()}>Print</Button></div>}
      />
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <div className="flex min-w-0 items-center gap-2">
          <Stepped what="day" onPrevious={() => goTo(addDays(date, -1))} onNext={() => goTo(addDays(date, 1))}>
            <DateField label="Date" hideLabel value={date} onChange={goTo} className="w-[220px]" />
          </Stepped>
        </div>
        <ShopField shops={shops} value={shop} onChange={setShop} />
      </div>
      {shops.isLoadingError && <LoadProblem what="list of shops" error={shops.error} onRetry={() => void shops.refetch()} />}
      <NotUpToDate query={away} />
      <Loaded query={away}>
        {({ people }) => (people.length === 0
          ? <EmptyState icon="people" title="Nobody is away on this day." body="Nobody has leave, a holiday or a day off." />
          : <DataTable caption={`Who is away on ${formatLongDay(date)}`} columns={COLUMNS} rows={people} rowKey={(row) => row.employeeId} />)}
      </Loaded>
    </>
  );
}
