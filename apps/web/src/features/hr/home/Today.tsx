import type { HrToday, TodayCounts } from '@/hooks/use-hr-home';
import { NO_SHOP } from '@/hooks/use-roster';
import { timeOn } from '../attendance/clock';
import { GROUPS, type Group } from '../attendance/day-text';
import { people } from '../payroll/payroll-format';
import { TextLink, Tile } from '../ui/basics';
import { DataTable, Pagination, usePages, type Column } from '../ui/table';
import { notStartedText } from './home-text';

/** The numbers that add up to everybody, with the group of the attendance page behind each. */
const NUMBERS = [
  ['in', 'in'], ['notIn', 'out'], ['onLeave', 'leave'], ['startsLater', 'later'], ['off', 'off'], ['noShift', 'no-shift'], ['hrMarks', 'hr-marks'],
] as const satisfies readonly (readonly [keyof TodayCounts, Group])[];
const groupOf = (group: Group) => GROUPS.find(({ value }) => value === group)!;
/** The pages of the list of shops are this long. */
const PAGE = 8;

type ShopRow = HrToday['shops'][number];

export function Today({ today: { date, at, counts, notStarted, shops } }: { today: HrToday }) {
  const path = (group: Group, shop?: string) => `/hr/attendance?date=${date}${shop ? `&shop=${shop}` : ''}&show=${group}`;
  // Leave that nobody can have yet is not a zero.
  const shown = NUMBERS.filter(([key]) => counts[key] !== null);
  const everybody = shown.reduce((sum, [key]) => sum + (counts[key] ?? 0), notStarted);
  return (
    <>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="hr-headline">Today</h2>
        <p className="hr-sub text-hr-muted">{people(everybody)}, as of {timeOn(date, at)}</p>
        <TextLink to="/hr/attendance" className="ml-auto">Attendance</TextLink>
      </div>
      <div className="flex flex-wrap gap-4">
        {shown.map(([key, group]) => {
          const count = counts[key] ?? 0;
          const { label, icon } = groupOf(group);
          const caption = key === 'in' && counts.late > 0 ? `${counts.late} of them late` : people(count).replace(/^\d+ /, '');
          return <Tile key={key} title={label} value={count} caption={caption} icon={icon} to={path(group)} />;
        })}
      </div>
      {(counts.late > 0 || notStarted > 0) && (
        <p className="hr-sub text-hr-muted">
          {counts.late > 0 && <TextLink to={path('late')}>Who came late</TextLink>}
          {counts.late > 0 && notStarted > 0 && '. '}
          {notStarted > 0 && notStartedText(notStarted)}
        </p>
      )}
      {shops.length > 1 && <ByShop shops={shops} shown={shown} path={path} />}
    </>
  );
}

function ByShop({ shops, shown, path }: { shops: ShopRow[]; shown: (typeof NUMBERS)[number][]; path: (group: Group, shop: string) => string }) {
  const nameOf = ({ shop }: ShopRow) => shop?.name ?? 'No shop';
  const number = (key: keyof TodayCounts, group: Group): Column<ShopRow> => {
    const { label } = groupOf(group);
    return {
      key, header: label, width: 84, right: true, sortBy: (row) => row[key] ?? 0,
      cell: (row) => (row[key] ? <TextLink to={path(group, row.shop?.id ?? NO_SHOP)} aria-label={`${label}, ${nameOf(row)}: ${row[key]}`}>{row[key]}</TextLink> : <span className="text-hr-muted">0</span>),
    };
  };
  const columns: Column<ShopRow>[] = [
    { key: 'shop', header: 'Shop', sortBy: nameOf, cell: nameOf },
    ...shown.flatMap(([key, group]) => (key === 'in' ? [number(key, group), number('late', 'late')] : [number(key, group)])),
  ];
  const pager = usePages(shops, columns, '', PAGE);
  return (
    <DataTable caption="Today by shop" columns={columns} rows={pager.rows} sorting={pager.sorting} rowKey={(row) => row.shop?.id ?? NO_SHOP}>
      {shops.length > PAGE && <Pagination pager={pager} />}
    </DataTable>
  );
}
