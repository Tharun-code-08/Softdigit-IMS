import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { humanizeEnum } from '@/lib/labels';
import { QueryErrorLine } from '@/components/shared/query-state';
import { LoadingSkeleton } from '@/components/shared/loading-skeleton';
import { toast } from 'sonner';
import { integrationKeys, integrationsApi, isRetryable, type Execution } from '@/api/integrations';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { RefreshCw, Repeat2 } from '@/components/ui/icons';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatWhen } from './integration-format';

const STATUS_VARIANT: Record<Execution['status'], 'success' | 'destructive' | 'secondary' | 'outline'> = {
  SUCCEEDED: 'success',
  FAILED: 'destructive',
  BLOCKED: 'destructive',
  NOT_ENTITLED: 'secondary',
  RETRYING: 'outline',
  PENDING: 'outline',
};

/** What the company's connectors and syncs did, newest first; one that failed can run again once fixed. */
export function ExecutionsCard({ canChange }: { canChange: boolean }) {
  const queryClient = useQueryClient();
  const executions = useQuery({ queryKey: integrationKeys.executions, queryFn: integrationsApi.executions });
  const retry = useMutation({
    mutationFn: (e: Execution) => integrationsApi.retryExecution(e.id),
    onSuccess: () => {
      toast.success('Running it again');
      void queryClient.invalidateQueries({ queryKey: integrationKeys.executions });
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'It could not run again')),
  });
  const rows = executions.data ?? [];
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="text-base">History</CardTitle>
        <Button size="sm" variant="ghost" onClick={() => void executions.refetch()} disabled={executions.isFetching}>
          <RefreshCw className="h-4 w-4" />
          Refresh
        </Button>
      </CardHeader>
      <CardContent>
        {executions.isError ? (
          <QueryErrorLine error={executions.error} what="run history" onRetry={() => void executions.refetch()} />
        ) : executions.isLoading ? (
          <LoadingSkeleton rows={3} cols={4} />
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing has run yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>What</TableHead>
                <TableHead>Detail</TableHead>
                <TableHead className="text-right" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="whitespace-nowrap text-sm">{formatWhen(e.updatedAt)}</TableCell>
                  <TableCell>
                    <Badge variant={STATUS_VARIANT[e.status] ?? 'outline'}>{humanizeEnum(e.status)}</Badge>
                  </TableCell>
                  <TableCell className="text-sm">
                    <div>{humanizeEnum(e.actionType)}</div>
                    <div className="text-xs text-muted-foreground">
                      {e.workflow.key}
                      {e.connection ? ` → ${e.connection}` : ''}
                    </div>
                  </TableCell>
                  <TableCell className="max-w-[26rem] text-sm" title={e.detail ?? ''}>
                    <span className="line-clamp-2">{e.detail}</span>
                  </TableCell>
                  <TableCell className="text-right">
                    {canChange && isRetryable(e) && (
                      <Button size="sm" variant="outline" disabled={retry.isPending} onClick={() => retry.mutate(e)}>
                        <Repeat2 className="h-4 w-4" />
                        Retry
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
