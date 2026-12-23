import { Link } from 'react-router-dom';
import { QueryErrorLine, QueryState } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { History } from '@/components/ui/icons';
import { useHrHistory, type HrHistoryFilters } from '@/hooks/use-hr-history';
import { formatRegionalDateTime } from '@/lib/format-money';
import { actionText, changeText } from './history-text';

/** Changes in HR, newest first. The server leaves out what this person may not see. */
export function HistoryLines({ filters, showEmployee = false }: { filters: HrHistoryFilters; showEmployee?: boolean }) {
  const history = useHrHistory(filters);
  return (
    <QueryState query={history} what="changes" emptyIcon={History} emptyTitle="No changes found" emptyDescription="Changes to staff, logins and pay are listed here as they happen.">
      {(lines) => (
        <>
          <ol className="divide-y divide-border">
            {lines.map((line) => (
              <li key={line.id} className="px-4 py-3 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <p className="font-medium">
                    {actionText(line.action)}
                    {showEmployee && line.employee ? (
                      <>
                        {' · '}
                        <Link className="text-primary hover:underline" to={`/hr/employees/${line.employee.id}?tab=history`}>{line.employee.name}</Link>
                      </>
                    ) : null}
                  </p>
                  <p className="text-xs text-muted-foreground"><time dateTime={line.at}>{formatRegionalDateTime(line.at)}</time> · {line.by}</p>
                </div>
                {line.changes.length ? (
                  <ul className="mt-1 space-y-0.5 text-muted-foreground">
                    {line.changes.map((change, index) => <li key={`${change.field}-${index}`} className="wrap-anywhere">{changeText(change)}</li>)}
                  </ul>
                ) : null}
                {line.reason ? <p className="mt-1 wrap-anywhere">Reason: {line.reason}</p> : null}
              </li>
            ))}
          </ol>
          {history.isFetchNextPageError ? (
            <QueryErrorLine error={history.error} what="older changes" onRetry={() => void history.fetchNextPage()} />
          ) : history.hasNextPage ? (
            <div className="flex justify-center py-3">
              <Button variant="outline" size="sm" onClick={() => void history.fetchNextPage()} loading={history.isFetchingNextPage} loadingLabel="Loading…">Show older changes</Button>
            </div>
          ) : null}
        </>
      )}
    </QueryState>
  );
}
