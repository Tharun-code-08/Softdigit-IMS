import { useState } from 'react';
import { QueryErrorLine, QueryState } from '@/components/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Calculator, Plus } from '@/components/ui/icons';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { MONTH_NAMES, useCreatePayrollRun, usePayrollRun, usePayrollRuns, type PayrollRun } from '@/hooks/use-payroll';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { RunDetail } from './RunDetail';
import { money, periodLabel, STATUS_LABEL } from './payroll-format';

const now = new Date();
const CURRENT_YEAR = now.getFullYear();
const CURRENT_MONTH = now.getMonth() + 1;

function statusVariant(status: PayrollRun['status']): 'default' | 'secondary' | 'outline' | 'destructive' {
  if (status === 'PAID') return 'default';
  if (status === 'APPROVED') return 'secondary';
  return 'outline';
}

export function RunsTab() {
  const user = useAuthStore((s) => s.user);
  const canBuild = hasPermission(user, 'employee:write');
  const canApprove = hasPermission(user, 'accounting:approve');
  const canPost = hasPermission(user, 'accounting:post');
  const runs = usePayrollRuns();
  const createRun = useCreatePayrollRun();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [year, setYear] = useState(String(CURRENT_YEAR));
  const [month, setMonth] = useState(String(CURRENT_MONTH));
  const [opening, setOpening] = useState(false);

  const run = usePayrollRun(selectedId ?? '', !!selectedId);

  async function reloadRun() {
    const { data } = await run.refetch({ throwOnError: true });
    if (!data) throw new Error('Could not load the payroll run.');
    return data;
  }

  async function onOpen() {
    setOpening(true);
    try {
      const created = await createRun.mutateAsync({ periodYear: Number(year), periodMonth: Number(month) });
      showActionSuccess({ message: `${MONTH_NAMES[Number(month) - 1]} run opened` });
      setSelectedId(created.id);
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not open the run') });
    } finally {
      setOpening(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Monthly runs</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-2 max-md:grid max-md:grid-cols-2 max-md:[&>*]:min-w-0 max-md:[&>button]:col-span-2">
            <div className="space-y-1">
              <Label htmlFor="run-month" className="text-xs text-muted-foreground">Month</Label>
              <Select value={month} onValueChange={setMonth}>
                <SelectTrigger id="run-month" className="w-40 max-md:w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {MONTH_NAMES.map((name, index) => (
                    <SelectItem key={name} value={String(index + 1)}>{name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="run-year" className="text-xs text-muted-foreground">Year</Label>
              <Select value={year} onValueChange={setYear}>
                <SelectTrigger id="run-year" className="w-28 max-md:w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {[CURRENT_YEAR - 1, CURRENT_YEAR, CURRENT_YEAR + 1].map((y) => (
                    <SelectItem key={y} value={String(y)}>{y}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button onClick={() => void onOpen()} loading={opening} loadingLabel="Opening…">
              <Plus className="h-4 w-4" aria-hidden="true" />
              Start a run
            </Button>
          </div>

          <QueryState
            query={runs}
            what="payroll runs"
            empty={<p className="text-sm text-muted-foreground">No runs yet. Start your first run for a month.</p>}
          >
            {(rows) => (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Period</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Staff</TableHead>
                    <TableHead className="text-right">Gross</TableHead>
                    <TableHead className="text-right" data-mobile-cell="amount">Net</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow
                      key={r.id}
                      data-testid={`payroll-run-${r.periodYear}-${r.periodMonth}`}
                      className={cn(selectedId === r.id && 'bg-accent')}
                    >
                      <TableCell className="text-sm font-medium">{periodLabel(r)}</TableCell>
                      <TableCell><Badge variant={statusVariant(r.status)}>{STATUS_LABEL[r.status]}</Badge></TableCell>
                      <TableCell className="text-right text-sm tabular-nums">{r.employeeCount ?? '—'}</TableCell>
                      <TableCell className="text-right text-sm tabular-nums">{money(r.grossTotal)}</TableCell>
                      <TableCell className="text-right text-sm tabular-nums">{money(r.netTotal)}</TableCell>
                      <TableCell className="text-right">
                        <Button variant="outline" size="sm" aria-label={`Open ${periodLabel(r)}`} onClick={() => setSelectedId(r.id)}>
                          <Calculator className="h-4 w-4" aria-hidden="true" />
                          Open
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </QueryState>
        </CardContent>
      </Card>

      {selectedId ? (
        // Only a first load that failed: a failed reload must not close the run and what it reports.
        <QueryState query={{ ...run, isError: run.isLoadingError }} what="payroll run">
          {(data) => (
            <RunDetail key={data.id} run={data} canBuild={canBuild} canApprove={canApprove} canPost={canPost} onReload={reloadRun} onClose={() => setSelectedId(null)} />
          )}
        </QueryState>
      ) : null}
      {selectedId && run.isRefetchError ? (
        <QueryErrorLine error={run.error} what="newest numbers of this run" onRetry={() => void run.refetch()} />
      ) : null}
    </div>
  );
}
