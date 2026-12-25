import { useHrShops } from '@/hooks/use-hr-setup';
import { useLeaveCalendar } from '@/hooks/use-leave-requests';
import { NotUpToDate } from '../attendance/NotUpToDate';
import { ALL_SHOPS, ShopField, shopIdOf } from '../attendance/ShopField';
import { addMonths, formatMonth } from '../data/dates';
import { companyToday, people as peopleText } from '../payroll/payroll-format';
import { Button, ButtonLink, Card, EmptyState, LoadProblem } from '../ui/basics';
import { DateField } from '../ui/fields';
import { Loaded, PageHeader, Stepped } from '../ui/page';
import { useParam } from '../ui/use-param';
import { LeaveDrawer } from './LeaveDrawer';
import { LeaveTabs } from './LeaveTabs';
import { MonthGrid, MonthMarks } from './MonthGrid';

const isMonth = (text: string) => /^20\d\d-(0[1-9]|1[0-2])$/.test(text);

/** The leave of everybody in a month, also one to come. */
export function LeaveCalendarPage() {
  const today = companyToday();
  const [asked, setMonth] = useParam('month');
  const month = isMonth(asked) ? asked : today.slice(0, 7);
  const [shop, setShop] = useParam('shop', ALL_SHOPS);
  const [open, setOpen] = useParam('open');
  const shops = useHrShops();
  const calendar = useLeaveCalendar({ month, shopId: shopIdOf(shop) });
  // While a year is typed the box already gives months like 0002-01.
  const goTo = (next: string) => { if (isMonth(next)) setMonth(next); };
  const away = `/hr/leave/away${shop === ALL_SHOPS ? '' : `?shop=${encodeURIComponent(shop)}`}`;

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Leave' }, { label: 'Calendar' }]}
        title="Leave calendar"
        subtitle={`${formatMonth(month)}. Press a day of leave to open it.`}
        actions={<ButtonLink look="secondary" icon="people" to={away}>Who is away</ButtonLink>}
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
      <NotUpToDate query={calendar} />
      <Loaded query={calendar}>
        {(rows) => (rows.length === 0 ? <EmptyState icon="people" title="Nobody works here in this month" body="Choose another month or another shop." /> : (
          <>
            <Card>
              <MonthGrid month={month} today={today} people={rows} onOpen={setOpen} />
              <div className="border-t border-hr-pressed px-4 py-2.5">
                {calendar.isFetchNextPageError ? <LoadProblem what="rest of the list" error={calendar.error} onRetry={() => void calendar.fetchNextPage()} /> : (
                  <div className="flex items-center gap-3">
                    <span className="hr-foot text-hr-muted">{peopleText(rows.length)}{calendar.hasNextPage ? ' loaded' : ''}</span>
                    {calendar.hasNextPage && <Button look="secondary" size="small" busy={calendar.isFetchingNextPage && 'Loading'} onClick={() => void calendar.fetchNextPage()}>Show more people</Button>}
                  </div>
                )}
              </div>
            </Card>
            <MonthMarks />
          </>
        ))}
      </Loaded>
      {open && <LeaveDrawer key={open} id={open} onClose={() => setOpen(null)} />}
    </>
  );
}
