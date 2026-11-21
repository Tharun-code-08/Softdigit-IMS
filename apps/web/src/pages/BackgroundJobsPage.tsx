import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/api/client';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { getApiErrorMessage } from '@/lib/api-error';
import { apiData } from '@/lib/api-data';

/** Admin -> Background jobs (B1.5): the company's failed background work, and a retry. */

export type JobFailureRow = { id: string; queue: string; queueLabel: string; jobName: string; jobId: string | null; errorName: string | null; errorMsg: string | null; attempts: number; failedAt: string };
type JobHealth = { failures: JobFailureRow[]; lastWeek: { queue: string; queueLabel: string; failed: number }[]; limit: number };

const body = <T,>(res: { data: unknown }) => apiData<T>(res);

function when(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function BackgroundJobsPage() {
  const qc = useQueryClient();
  const health = useQuery({ queryKey: ['settings', 'jobs'], queryFn: async () => body<JobHealth>(await api.get('/settings/jobs')), retry: false });
  const retry = useMutation({
    mutationFn: async (id: string) => api.post(`/settings/jobs/failures/${id}/retry`),
    onSuccess: () => {
      toast.success('The job is running again. Check back in a minute.');
      void qc.invalidateQueries({ queryKey: ['settings', 'jobs'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'The job could not be run again.')),
  });

  const failures = health.data?.failures ?? [];
  const lastWeek = health.data?.lastWeek ?? [];

  return (
    <AppLayout active="Settings">
      <PageHeader title="Background jobs" description="Work the system does in the background for your company (backups, imports, notifications) that failed after every retry" />
      {health.isError ? <p role="alert" className="mb-4 text-sm text-destructive">{getApiErrorMessage(health.error, 'Could not load background jobs.')}</p> : null}
      {health.data ? (
        lastWeek.length === 0 ? (
          <Card className="mb-4 border-emerald-300 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-950/30" data-testid="jobs-healthy">
            <CardContent className="py-3 text-sm"><strong>All clear.</strong> No background job failed in the last 7 days.</CardContent>
          </Card>
        ) : (
          <Card className="mb-4 border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-950/30" data-testid="jobs-failing">
            <CardContent className="py-3 text-sm">
              <strong>Failed in the last 7 days:</strong> {lastWeek.map((g) => `${g.queueLabel} ${g.failed}`).join(', ')}.
            </CardContent>
          </Card>
        )
      ) : null}
      <Card>
        <CardHeader><CardTitle className="text-base">Failed jobs</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/40 text-left text-xs uppercase text-muted-foreground">
              <tr><th className="px-3 py-2">Failed</th><th className="px-3 py-2">Kind</th><th className="px-3 py-2">Error</th><th className="px-3 py-2">Tries</th><th className="px-3 py-2" /></tr>
            </thead>
            <tbody>
              {health.isLoading ? (
                <tr><td colSpan={5} className="px-3 py-4 text-muted-foreground">Loading…</td></tr>
              ) : failures.length === 0 ? (
                <tr><td colSpan={5} className="px-3 py-4 text-muted-foreground">No failed jobs.</td></tr>
              ) : (
                failures.map((f) => (
                  <tr key={f.id} className="border-b align-top last:border-0">
                    <td className="whitespace-nowrap px-3 py-2">{when(f.failedAt)}</td>
                    <td className="px-3 py-2"><div>{f.queueLabel}</div><div className="text-xs text-muted-foreground">{f.jobName}</div></td>
                    <td className="px-3 py-2 text-xs text-destructive">{f.errorMsg ?? f.errorName ?? 'Unknown error'}</td>
                    <td className="px-3 py-2">{f.attempts}</td>
                    <td className="px-3 py-2 text-right">
                      {f.jobId ? (
                        <Button size="sm" variant="outline" disabled={retry.isPending} onClick={() => retry.mutate(f.id)} aria-label={`Run again: ${f.queueLabel} ${when(f.failedAt)}`}>
                          Run again
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>
      {health.data ? <p className="mt-2 text-xs text-muted-foreground">Showing the newest {health.data.limit}. A job can be run again while it is still kept (about a week).</p> : null}
    </AppLayout>
  );
}

export default BackgroundJobsPage;
