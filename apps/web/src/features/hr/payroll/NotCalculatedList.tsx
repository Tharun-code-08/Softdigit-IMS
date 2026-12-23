import type { NotCalculated, PayGap, PayrollRun } from '@/hooks/use-payroll';
import { TextLink } from '../ui/basics';
import { monthOf, REASON_LABEL } from './payroll-format';

type Period = Pick<PayrollRun, 'periodYear' | 'periodMonth'>;

const payPath = (employeeId: string, period: Period) => `/hr/payroll/structures?employee=${encodeURIComponent(employeeId)}&month=${monthOf(period)}`;

const LIST = 'hr-sub max-h-60 list-disc space-y-1 overflow-y-auto pl-5';

/** The people a run does not pay, each with the reason. With `linksFor`, the run's month, a name leads to the screen that fixes it. */
export function NotCalculatedList({ items, linksFor }: { items: NotCalculated[]; linksFor?: Period }) {
  return (
    <ul className={LIST}>
      {items.map((item) => (
        <li key={item.employeeId}>
          {linksFor
            ? <TextLink to={item.reason === 'NO_PAY_LINES' || item.reason === 'HOURLY' ? payPath(item.employeeId, linksFor) : `/hr/employees/${encodeURIComponent(item.employeeId)}`}>{item.name}</TextLink>
            : <span className="font-semibold">{item.name}</span>}{' '}
          <span className="text-hr-muted">({item.employeeCode}): {REASON_LABEL[item.reason] ?? 'not calculated'}</span>
        </li>
      ))}
    </ul>
  );
}

/** The people a run pays for only a part of the days they were employed, because no earning covers the others. */
export function PayGapList({ items, linksFor }: { items: PayGap[]; linksFor: Period }) {
  return (
    <ul className={LIST}>
      {items.map((item) => (
        <li key={item.employeeId}>
          <TextLink to={payPath(item.employeeId, linksFor)}>{item.name}</TextLink>{' '}
          <span className="text-hr-muted">({item.employeeCode}): {item.unpaidDays} {item.unpaidDays === 1 ? 'day' : 'days'} without pay</span>
        </li>
      ))}
    </ul>
  );
}
