import { useSearchParams } from 'react-router-dom';
import { useHrShops } from '@/hooks/use-hr-setup';
import { useLeaveCalendar } from '@/hooks/use-leave-requests';
import { anyMonthIn } from '../attendance/clock';
import { NotUpToDate } from '../attendance/NotUpToDate';
import { ALL_SHOPS, ShopField, shopIdOf } from '../attendance/ShopField';
import { addMonths, formatMonth } from '../data/dates';
import { companyToday } from '../payroll/payroll-format';
import { Button, ButtonLink, EmptyState, LoadProblem } from '../ui/basics';
import { DateField } from '../ui/fields';
import { Loaded, PageHeader, Stepped } from '../ui/page';
import { useParam } from '../ui/use-param';
import { LeaveDrawer } from './LeaveDrawer';
import { LeaveTabs } from './LeaveTabs';
import { Legend, MonthGrid } from './MonthGrid';

/** Who is on leave in one month, also in one that lies ahead. */
export function LeaveCalendarPage() {
  const today = companyToday();
  const [params] = useSearchParams();
  const [, setMonth] = useParam('month');
  const month = anyMonthIn(params.get('month') ?? '', today);
  const [shop, setShop] = useParam('shop', ALL_SHOPS);
  const [open, setOpen] = useParam('open');
  const shops = useHrShops();
  const people = useLeaveCalendar({ month, shopId: shopIdOf(shop) });
  // While a year is typed the box already gives months like 0002-01.
  const goTo = (next: string) => { if (/^20\d\d-/.test(next)) setMonth(next); };

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Leave', to: '/hr/leave/requests' }, { label: 'Calendar' }]}
        title="Leave calendar"
        subtitle={`${formatMonth(month)}. Press a day of leave, or one that waits for an answer, to open it.`}
        actions={<ButtonLink look="secondary" icon="people" to={`/hr/leave/away${shop === ALL_SHOPS ? '' : `?shop=${shop}`}`}>Who is away</ButtonLink>}
      />
      <LeaveTabs />
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Stepped what="month" onPrevious={() => goTo(addMonths(month, -1))} onNext={() => goTo(addMonths(month, 1))}>
            <DateField kind="month" label="Month" hideLabel value={month} onChange={goTo} className="w-[220px]" />
          </Stepped>
        </div>
        <ShopField shops={shops} value={shop} onChange={setShop} />
      </div>
      {shops.isLoadingError && <LoadProblem what="list of shops" error={shops.error} onRetry={() => void shops.refetch()} />}
      <NotUpToDate query={people} />
      <Loaded query={people}>
        {(rows) => (rows.length === 0 ? <EmptyState icon="people" title="Nobody works here in this month" body="Choose another month or another shop." /> : (
          <>
            <MonthGrid month={month} today={today} rows={rows} onOpen={setOpen} />
            {people.isFetchNextPageError ? <LoadProblem what="rest of the list" error={people.error} onRetry={() => void people.fetchNextPage()} /> : people.hasNextPage && (
              <div className="flex justify-center"><Button look="secondary" size="small" busy={people.isFetchingNextPage && 'Loading'} onClick={() => void people.fetchNextPage()}>Show more people</Button></div>
            )}
            <Legend />
          </>
        ))}
      </Loaded>
      {open && <LeaveDrawer key={open} id={open} onClose={() => setOpen(null)} />}
    </>
  );
}
