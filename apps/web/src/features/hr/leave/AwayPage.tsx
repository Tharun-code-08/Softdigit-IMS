import { useSearchParams } from 'react-router-dom';
import { useHrShops } from '@/hooks/use-hr-setup';
import { useAway, type Away } from '@/hooks/use-leave-requests';
import { NO_SHOP } from '@/hooks/use-roster';
import { anyDayIn } from '../attendance/clock';
import { NotUpToDate } from '../attendance/NotUpToDate';
import { ALL_SHOPS, ShopField, shopIdOf } from '../attendance/ShopField';
import { addDays, formatLongDay } from '../data/dates';
import { companyToday } from '../payroll/payroll-format';
import { Button, EmptyState, LoadProblem } from '../ui/basics';
import { DateField } from '../ui/fields';
import { Loaded, PageHeader, Stepped } from '../ui/page';
import { DataTable, PersonCell, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { withPart } from './leave-text';
import { LeaveTabs } from './LeaveTabs';

const WHY: Record<Away['why'], string> = { LEAVE: 'Leave', HOLIDAY: 'Holiday', OFF: 'Day off' };
const COLUMNS: Column<Away>[] = [
  { key: 'name', header: 'Name', cell: ({ name, designation, employeeCode }) => <PersonCell name={name} sub={designation ?? employeeCode} /> },
  { key: 'why', header: 'Away', width: 220, cell: ({ why, part }) => withPart(WHY[why], part) },
];

/** Who does not work on one day. The list can be printed for the shop, so it never says which leave it is. */
export function AwayPage() {
  const today = companyToday();
  const [params] = useSearchParams();
  const [, setDate] = useParam('date');
  const date = anyDayIn(params.get('date') ?? '', today);
  const [shop, setShop] = useParam('shop', ALL_SHOPS);
  const shops = useHrShops();
  const away = useAway({ date, shopId: shopIdOf(shop) });
  // While a year is typed the box already gives days like 0002-01-01.
  const goTo = (day: string) => { if (/^20\d\d-/.test(day)) setDate(day); };
  const where = shop === ALL_SHOPS ? 'All shops' : shop === NO_SHOP ? 'People without a shop' : shops.data?.find(({ id }) => id === shop)?.name;

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Leave', to: '/hr/leave/requests' }, { label: 'Who is away' }]}
        title="Who is away"
        subtitle={[formatLongDay(date), where].filter(Boolean).join('. ')}
        actions={<Button icon="file" disabled={!away.data?.length} onClick={() => window.print()} className="print:hidden">Print</Button>}
      />
      <div className="flex flex-col gap-5 print:hidden">
        <LeaveTabs />
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Stepped what="day" onPrevious={() => goTo(addDays(date, -1))} onNext={() => goTo(addDays(date, 1))}>
              <DateField label="Date" hideLabel value={date} onChange={goTo} className="w-[220px]" />
            </Stepped>
          </div>
          <ShopField shops={shops} value={shop} onChange={setShop} />
        </div>
        {shops.isLoadingError && <LoadProblem what="list of shops" error={shops.error} onRetry={() => void shops.refetch()} />}
      </div>
      <NotUpToDate query={away} />
      <Loaded query={away}>
        {(people) => (people.length > 0
          ? <DataTable caption="Who is away" columns={COLUMNS} rows={people} rowKey={({ employeeId }) => employeeId} />
          : <EmptyState icon="people" title="Nobody is away on this day." body="Leave, holidays and days off show here." />)}
      </Loaded>
    </>
  );
}
