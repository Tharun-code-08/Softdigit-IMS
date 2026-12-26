import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { fetchAttendanceMonth, useAttendanceMonth, type MonthRow } from '@/hooks/use-attendance';
import { useClosesMonths, useClosingMonths } from '@/hooks/use-hr-months';
import { useHrShops } from '@/hooks/use-hr-setup';
import { useLeaveAvailable } from '@/hooks/use-leave';
import type { CsvColumn } from '@/lib/csv';
import { addDays, addMonths, daysInMonth, formatMonth } from '../data/dates';
import { companyToday, people } from '../payroll/payroll-format';
import { Button, Card, EmptyState, LoadProblem } from '../ui/basics';
import { DateField } from '../ui/fields';
import { Loaded, PageHeader, Stepped } from '../ui/page';
import { useParam } from '../ui/use-param';
import { anyDayIn, monthIn } from './clock';
import { CorrectDialog, daysText } from './CorrectDialog';
import { DayDrawer } from './DayDrawer';
import { monthDayText } from './day-text';
import { keyOf, MonthLegend, MonthTable, type ChosenDay } from './MonthTable';
import { NotUpToDate } from './NotUpToDate';
import { ALL_SHOPS, ShopField, shopIdOf } from './ShopField';
import { useAttendanceExport } from './use-export';

const NONE_CHOSEN: ReadonlyMap<string, ChosenDay> = new Map();

const LEAVE_COLUMNS: CsvColumn<MonthRow>[] = [{ header: 'On leave', value: (row) => row.leave }, { header: 'Unpaid leave', value: (row) => row.unpaidLeave }];

const exportColumns = (month: string, hasLeave: boolean): CsvColumn<MonthRow>[] => [
  { header: 'Employee number', value: (row) => row.employeeCode },
  { header: 'Name', value: (row) => row.name },
  { header: 'Shop', value: (row) => row.shop?.name },
  ...Array.from({ length: daysInMonth(month) }, (_, index) => ({
    header: String(index + 1),
    value: (row: MonthRow) => { const day = row.days[index]; return day && monthDayText(day); },
  })),
  { header: 'Late', value: (row) => row.late },
  { header: 'Absent', value: (row) => row.absent },
  ...(hasLeave ? LEAVE_COLUMNS : []),
  { header: 'Waiting for HR', value: (row) => row.waiting },
];

/**
 * The chosen days belong to the month and shop on the page, also when Back of the browser shows others. Only the window that
 * changes them stays open then: it names its days, and has to tell what was saved.
 */
type Choice = { place: string; days: ReadonlyMap<string, ChosenDay>; changing?: true };

export function AttendanceMonthPage() {
  const today = companyToday();
  const thisMonth = today.slice(0, 7);
  const [params, setParams] = useSearchParams();
  const month = monthIn(params.get('month') ?? '', today);
  const [shop, setShop] = useParam('shop', ALL_SHOPS);
  const [open, day] = [params.get('open'), params.get('day')];
  const [choice, setChoice] = useState<Choice | null>(null);
  const place = `${month} ${shop}`;
  /** Null while days are opened, not chosen. */
  const chosen = choice?.place === place ? choice.days : null;
  const setChosen = (days: Choice['days'] | null) => setChoice(days && { place, days });
  const shops = useHrShops();
  const asked = { month, shopId: shopIdOf(shop) };
  const attendance = useAttendanceMonth(asked);
  const file = useAttendanceExport();
  const hasLeave = useLeaveAvailable(true).data?.available === true;
  const title = formatMonth(month);
  const closing = useClosingMonths(useClosesMonths()).data?.find((one) => one.month === month);
  // The server takes changes back to the first day of last month, and where months are closed in every one that is still open. Somebody
  // who was added late can have open days in a closed month too.
  const mayChoose = closing?.status === 'OPEN' || ((!closing || !!closing.notClosed) && month >= addMonths(thisMonth, -1));

  function goTo(next: string) {
    // While a year is typed the box already gives months like 0002-01.
    if (!/^20\d\d-/.test(next)) return;
    setChosen(null);
    setParams((now) => { const all = new URLSearchParams(now); all.set('month', monthIn(next, today)); return all; });
  }
  /** Person and day in one step: two changes of the address after each other would lose the first. */
  const openDay = (at: { employeeId: string; date: string } | null) => setParams((now) => {
    const all = new URLSearchParams(now);
    if (at) { all.set('open', at.employeeId); all.set('day', at.date); } else { all.delete('open'); all.delete('day'); }
    return all;
  });
  const save = () => void file.save({
    name: `attendance-${month}`, from: `${month}-01`, to: addDays(`${addMonths(month, 1)}-01`, -1), shopId: asked.shopId,
    rows: () => fetchAttendanceMonth(asked), columns: exportColumns(month, hasLeave),
  });

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Attendance', to: '/hr/attendance' }, { label: 'Month' }]}
        title={title}
        subtitle="Results for everyone, day by day. Open a day to see its check-ins."
        actions={(
          <>
            <Button look="secondary" icon="download" busy={file.exporting && 'Exporting'} onClick={save}>Export</Button>
            {mayChoose && !chosen && <Button icon="edit" onClick={() => setChosen(NONE_CHOSEN)}>Change many days</Button>}
          </>
        )}
      />
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Stepped what="month" onPrevious={() => goTo(addMonths(month, -1))} onNext={month < thisMonth ? () => goTo(addMonths(month, 1)) : undefined}>
            <DateField kind="month" label="Month" hideLabel value={month} onChange={goTo} className="w-[220px]" />
          </Stepped>
        </div>
        <ShopField shops={shops} value={shop} onChange={(next) => { setChosen(null); setShop(next); }} />
      </div>
      {shops.isLoadingError && <LoadProblem what="list of shops" error={shops.error} onRetry={() => void shops.refetch()} />}
      {chosen && (
        <div className="flex flex-wrap items-center gap-3 rounded-hr-control bg-hr-accent-subtle px-4 py-2.5">
          <span role="status" className="hr-sub-strong min-w-0 flex-1 text-hr-accent">{chosen.size > 0 ? `${daysText(chosen.size)} chosen` : 'Choose days, a date for everybody, or all working days of a person. Days off and holidays only one by one.'}</span>
          <Button size="small" icon="edit" disabled={chosen.size === 0} onClick={() => setChoice({ place, days: chosen, changing: true })}>Change them</Button>
          <Button look="secondary" size="small" disabled={chosen.size === 0} onClick={() => setChosen(NONE_CHOSEN)}>Clear</Button>
          <Button look="tertiary" size="small" onClick={() => setChosen(null)}>Stop choosing</Button>
        </div>
      )}
      <NotUpToDate query={attendance} />
      <Loaded query={attendance}>
        {(rows) => (rows.length === 0 ? <EmptyState icon="people" title="Nobody works here in this month" body="Choose another month or another shop." /> : (
          <>
            <Card>
              <MonthTable month={month} today={today} rows={rows} onOpen={(row, { date }) => openDay({ employeeId: row.employeeId, date })} choosing={chosen ? { chosen, onChange: setChosen } : undefined} />
              <div className="border-t border-hr-pressed px-4 py-2.5">
                {attendance.isFetchNextPageError ? <LoadProblem what="next page of the month" error={attendance.error} onRetry={() => void attendance.fetchNextPage()} /> : (
                  <div className="flex items-center gap-3">
                    <span className="hr-foot text-hr-muted">{people(rows.length)}{attendance.hasNextPage ? ' loaded' : ''}</span>
                    {attendance.hasNextPage && <Button look="secondary" size="small" busy={attendance.isFetchingNextPage && 'Loading'} onClick={() => void attendance.fetchNextPage()}>Load more</Button>}
                  </div>
                )}
              </div>
            </Card>
            <MonthLegend rows={rows} />
          </>
        ))}
      </Loaded>
      {open && day && <DayDrawer key={`${open} ${day}`} employeeId={open} date={anyDayIn(day, today)} onClose={() => openDay(null)} />}
      {choice?.changing && (
        <CorrectDialog
          title="Change many days"
          about={`${daysText(choice.days.size)} of ${people(new Set([...choice.days.values()].map((one) => one.employeeId)).size)}`}
          days={[...choice.days.values()].map(({ employeeId, date }) => ({ employeeId, date }))}
          onClose={() => setChoice((now) => now && { ...now, changing: undefined })}
          onSaved={(done) => setChoice((now) => now && { ...now, days: new Map([...now.days].filter(([key]) => !done.some((day) => keyOf(day) === key))) })}
        />
      )}
    </>
  );
}
