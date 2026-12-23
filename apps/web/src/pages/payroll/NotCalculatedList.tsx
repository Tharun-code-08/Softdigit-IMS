import { Link } from 'react-router-dom';
import type { NotCalculated, PayGap, PayrollRun } from '@/hooks/use-payroll';
import { REASON_LABEL } from './payroll-format';

type Period = Pick<PayrollRun, 'periodYear' | 'periodMonth'>;

const payPath = (employeeId: string, { periodYear, periodMonth }: Period) =>
  `/payroll?employee=${encodeURIComponent(employeeId)}&month=${periodYear}-${String(periodMonth).padStart(2, '0')}`;

/** The people a run does not pay, each with the reason. With `linksFor`, the run's month, a name leads to the screen that fixes it. */
export function NotCalculatedList({ items, linksFor }: { items: NotCalculated[]; linksFor?: Period }) {
  return (
    <ul className="max-h-60 list-disc space-y-1 overflow-y-auto pl-5 text-sm">
      {items.map((item) => (
        <li key={item.employeeId}>
          {linksFor ? (
            <Link
              className="font-medium text-primary hover:underline"
              to={item.reason === 'NO_PAY_LINES' || item.reason === 'HOURLY' ? payPath(item.employeeId, linksFor) : `/employees?record=${encodeURIComponent(item.employeeId)}`}
            >
              {item.name}
            </Link>
          ) : (
            <span className="font-medium">{item.name}</span>
          )}{' '}
          <span className="text-muted-foreground">({item.employeeCode}): {REASON_LABEL[item.reason] ?? 'not calculated'}</span>
        </li>
      ))}
    </ul>
  );
}

/** The people a run pays for only a part of the days they were employed, because no earning covers the others. */
export function PayGapList({ items, linksFor }: { items: PayGap[]; linksFor: Period }) {
  return (
    <ul className="max-h-60 list-disc space-y-1 overflow-y-auto pl-5 text-sm">
      {items.map((item) => (
        <li key={item.employeeId}>
          <Link className="font-medium text-primary hover:underline" to={payPath(item.employeeId, linksFor)}>{item.name}</Link>{' '}
          <span className="text-muted-foreground">({item.employeeCode}): {item.unpaidDays} {item.unpaidDays === 1 ? 'day' : 'days'} without pay</span>
        </li>
      ))}
    </ul>
  );
}
