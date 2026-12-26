import { useHrHistory, type HrHistoryFilters } from '@/hooks/use-hr-history';
import { formatRegionalDateTime } from '@/lib/format-money';
import { Button, Card, EmptyState, LoadProblem, TextLink } from '../ui/basics';
import { Loaded } from '../ui/page';
import { actionText, changeText } from './history-text';

/** Changes in HR, newest first. The server leaves out what this person may not see. */
export function HistoryLines({ filters, showEmployee = false }: { filters: HrHistoryFilters; showEmployee?: boolean }) {
  const history = useHrHistory(filters);
  return (
    <Loaded query={history}>
      {(lines) => (lines.length === 0 ? (
        <EmptyState icon="refresh" title="No changes found" body={`Changes to ${filters.kind === 'leave' ? 'leave, leave types, opening balances and days by hand' : 'staff, logins, pay, shops, shifts, roster, holidays, attendance and settings'} are listed here as they happen.`} />
      ) : (
        <Card>
          <ol>
            {lines.map((line) => (
              <li key={line.id} className="hr-sub border-t border-hr-pressed px-4 py-3 first:border-t-0">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <p className="font-semibold">
                    {actionText(line.action)}
                    {showEmployee && line.employee && <>{' · '}<TextLink to={`/hr/employees/${line.employee.id}?tab=history`}>{line.employee.name}</TextLink></>}
                  </p>
                  <p className="hr-foot text-hr-muted"><time dateTime={line.at}>{formatRegionalDateTime(line.at)}</time> · {line.by}</p>
                </div>
                {line.changes.length > 0 && (
                  <ul className="mt-1 space-y-0.5 text-hr-muted">
                    {line.changes.map((change, index) => <li key={`${change.field}-${index}`} className="wrap-anywhere">{changeText(change, line.action)}</li>)}
                  </ul>
                )}
                {line.reason && <p className="mt-1 wrap-anywhere">Reason: {line.reason}</p>}
              </li>
            ))}
          </ol>
          {history.isFetchNextPageError ? (
            <LoadProblem what="older changes" error={history.error} onRetry={() => void history.fetchNextPage()} />
          ) : history.hasNextPage && (
            <div className="flex justify-center border-t border-hr-pressed py-3">
              <Button look="secondary" size="small" busy={history.isFetchingNextPage && 'Loading'} onClick={() => void history.fetchNextPage()}>Show older changes</Button>
            </div>
          )}
        </Card>
      ))}
    </Loaded>
  );
}
