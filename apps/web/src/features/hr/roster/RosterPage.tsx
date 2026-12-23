import { useState } from 'react';
import { useHrShops } from '@/hooks/use-hr-setup';
import { NO_SHOP, useRoster, type RosterRow, type UsualShift } from '@/hooks/use-roster';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { addDays, eachDay, formatWeek, mondayOf } from '../data/dates';
import { companyToday, people } from '../payroll/payroll-format';
import { Button, Card, EmptyState, LoadProblem, Note } from '../ui/basics';
import { DateField, SelectField } from '../ui/fields';
import { Loaded, PageHeader, Stepped } from '../ui/page';
import { useParam } from '../ui/use-param';
import { AssignDialog } from './AssignDialog';
import { startDay, startEmpty, startUsual, type AssignStart } from './assign-form';
import { RosterGrid, type RosterActions } from './RosterGrid';
import { RosterTabs } from './RosterTabs';
import { TakeBackUsualDialog } from './TakeBackUsualDialog';
import { weekIn } from './roster-text';

const ALL = 'all';

const NOBODY: Record<string, { title: string; body: string }> = {
  [ALL]: { title: 'Nobody works here in this week', body: 'Choose another week, or add employees first.' },
  [NO_SHOP]: { title: 'Everybody has a shop', body: 'People without a shop are listed here.' },
};
const NOBODY_AT_SHOP = { title: 'Nobody works at this shop', body: 'Choose another shop to see its roster.' };

export function RosterPage() {
  const today = companyToday();
  const canChange = useAuthStore((s) => hasPermission(s.user, 'employee:write'));
  const [weekInAddress, setWeek] = useParam('week');
  const [shop, setShop] = useParam('shop', ALL);
  const [assign, setAssign] = useParam('assign');
  const [pressed, setPressed] = useState<AssignStart | null>(null);
  // A date is typed part by part, and each part is a day of its own. The box keeps it, or the next part would change another day.
  const [typedDay, setTypedDay] = useState<string | null>(null);
  const [takingBack, setTakingBack] = useState<{ row: RosterRow; usual: UsualShift } | null>(null);
  const week = weekIn(weekInAddress, today);
  const days = eachDay(week, addDays(week, 6));
  const shops = useHrShops();
  const roster = useRoster({ from: week, to: days[6], shopId: shop === ALL ? undefined : shop });
  const start = pressed ?? (assign ? startEmpty(today) : null);

  const actions: RosterActions = {
    openDay: (row, day) => setPressed(startDay(row, day, today)),
    changeUsual: (row) => setPressed(startUsual(row, today)),
    takeBack: (row, usual) => setTakingBack({ row, usual }),
  };
  function goTo(day: string) {
    setTypedDay(day);
    // While a year is typed the box already gives days like 0002-01-01.
    if (/^20\d\d-/.test(day) && mondayOf(day) !== week) setWeek(mondayOf(day));
  }
  function closeAssign() {
    setPressed(null);
    if (assign) setAssign(null);
  }

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Shifts and roster', to: '/hr/roster' }, { label: 'Roster' }]}
        title="Roster"
        subtitle="Who works which shift."
        actions={canChange && <Button icon="plus" onClick={() => setAssign('yes')}>Assign shifts</Button>}
      />
      <RosterTabs />
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-0 items-center gap-2" onBlur={() => setTypedDay(null)}>
          <Stepped what="week" onPrevious={() => setWeek(addDays(week, -7))} onNext={() => setWeek(addDays(week, 7))}>
            <DateField label="Week" hideLabel value={typedDay ?? week} display={formatWeek(week)} onChange={goTo} className="w-[240px]" />
          </Stepped>
        </div>
        <SelectField
          label="Shop"
          hideLabel
          placeholder="Choose a shop"
          value={shop}
          onChange={(next) => setShop(next === ALL ? null : next)}
          options={[{ value: ALL, label: 'All shops' }, ...(shops.data ?? []).map(({ id, name }) => ({ value: id, label: name })), { value: NO_SHOP, label: 'No shop' }]}
          className="w-[220px]"
        />
      </div>
      {shops.isLoadingError && <LoadProblem what="list of shops" error={shops.error} onRetry={() => void shops.refetch()} />}
      <Loaded query={roster}>
        {(rows) => (rows.length === 0 ? <EmptyState icon="people" {...(NOBODY[shop] ?? NOBODY_AT_SHOP)} /> : (
          <>
            <Card>
              <RosterGrid week={week} days={days} today={today} rows={rows} actions={canChange ? actions : undefined} />
              <div className="border-t border-hr-pressed px-4 py-2.5">
                {roster.isFetchNextPageError ? <LoadProblem what="next page of the roster" error={roster.error} onRetry={() => void roster.fetchNextPage()} /> : (
                  <div className="flex items-center gap-3">
                    <span className="hr-foot text-hr-muted">{people(rows.length)}{roster.hasNextPage ? ' loaded' : ''}</span>
                    {roster.hasNextPage && <Button look="secondary" size="small" busy={roster.isFetchingNextPage && 'Loading'} onClick={() => void roster.fetchNextPage()}>Load more</Button>}
                  </div>
                )}
              </div>
            </Card>
            {rows.some((row) => row.days.some((day) => day.changed)) && <Note icon="edit">Set for this day only.</Note>}
          </>
        ))}
      </Loaded>
      {canChange && start && <AssignDialog start={start} rows={roster.data ?? []} onClose={closeAssign} />}
      {canChange && takingBack && <TakeBackUsualDialog name={takingBack.row.name} usual={takingBack.usual} onClose={() => setTakingBack(null)} />}
    </>
  );
}
