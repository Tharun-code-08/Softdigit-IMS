import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { QueryErrorLine, QueryState } from '@/components/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useEmployee, type EmployeeRef } from '@/hooks/use-employees';
import { useAddStructureLine, useEmployeeStructure, useSalaryComponents, type StructureLine } from '@/hooks/use-payroll';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/lib/permissions';
import { formatDate } from '../accounting/format-date';
import { EmployeePicker } from '../employees/EmployeePicker';
import { LabelledField } from '../employees/LabelledField';
import { FIRST_PAYROLL_YEAR, unfinishedInputs, yearProblem } from '../employees/typed-inputs';
import { EndPayLineDialog } from './EndPayLineDialog';
import { companyToday, money } from './payroll-format';

const STATE_LABEL: Record<StructureLine['state'], string> = { CURRENT: 'Current', UPCOMING: 'Upcoming', ENDED: 'Ended' };

/**
 * What one employee is paid. The employee is in the address (`?employee=`), so other screens can open it directly. A run
 * adds its own month (`&month=2026-12`), because that is the month the missing pay is for.
 */
export function StructuresTab() {
  const [params, setParams] = useSearchParams();
  const employeeId = params.get('employee') ?? '';
  const runMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(params.get('month') ?? '') ? params.get('month') : null;
  const [picked, setPicked] = useState<EmployeeRef | null>(null);
  const record = useEmployee(employeeId, !!employeeId);
  // Undefined until it is known; a record that cannot be read counts as one without a joining date.
  const joiningDate = record.data ? (record.data.joiningDate?.slice(0, 10) ?? null) : record.isError ? null : undefined;
  const employee: EmployeeRef | null = record.data ?? (picked?.id === employeeId ? picked : null);

  function pick(next: EmployeeRef | null) {
    if (!next) return;
    setPicked(next);
    setParams({ employee: next.id }, { replace: true });
  }

  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="text-base">What each employee is paid</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <LabelledField label="Employee" className="max-w-md">
          {/* Archived people too: someone who left this month may still need a pay line. */}
          {(control) => <EmployeePicker {...control} state="all" value={employee} onChange={pick} />}
        </LabelledField>
        {record.isError ? (
          <QueryErrorLine error={record.error} what="employee" onRetry={() => void record.refetch()} />
        ) : null}
        {record.data?.payType === 'HOURLY' ? (
          <p className="text-sm text-muted-foreground">
            Paid per hour now, so an amount set here is per hour. Payroll cannot calculate it yet, because hours are not recorded. To set a monthly amount, first change the pay basis on the{' '}
            <Link className="font-medium text-primary hover:underline" to={`/employees?record=${encodeURIComponent(employeeId)}`}>employee record</Link>.
          </p>
        ) : null}
        {employeeId ? <PayLines key={employeeId} employeeId={employeeId} employeeName={employee?.name ?? 'This employee'} joiningDate={joiningDate} runMonth={runMonth} hourly={record.data?.payType === 'HOURLY'} /> : null}
      </CardContent>
    </Card>
  );
}

/** `effectiveFrom` is null until someone changes the date: the box then shows the suggested one. */
const emptyDraft: { componentId: string; amount: string; effectiveFrom: string | null } = { componentId: '', amount: '', effectiveFrom: null };

/**
 * Pay is counted by day, so the first amount of a component starts with the month (or the joining date), not today:
 * otherwise pay typed late in the month would cover only the days that are left. An amount that is only planned is
 * suggested to be replaced from its own first day. '' while it cannot be known yet.
 */
function suggestedFrom(componentId: string, lines: StructureLine[] | undefined, joiningDate: string | null | undefined, runMonth: string | null): string {
  if (!componentId || !lines || joiningDate === undefined) return '';
  const today = companyToday();
  const ofComponent = lines.filter((l) => l.componentId === componentId);
  if (ofComponent.length > 0) {
    // The server sends them oldest first.
    return ofComponent.every((l) => l.state === 'UPCOMING') ? ofComponent[0].effectiveFrom.slice(0, 10) : today;
  }
  const monthStart = `${runMonth ?? today.slice(0, 7)}-01`;
  return joiningDate && joiningDate > monthStart ? joiningDate : monthStart;
}

function PayLines({ employeeId, employeeName, joiningDate, runMonth, hourly }: {
  employeeId: string;
  employeeName: string;
  joiningDate: string | null | undefined;
  runMonth: string | null;
  hourly: boolean;
}) {
  const lines = useEmployeeStructure(employeeId);
  const components = useSalaryComponents();
  const addLine = useAddStructureLine(employeeId);
  const canManage = useAuthStore((s) => hasPermission(s.user, 'payroll:manage'));
  const [draft, setDraft] = useState(emptyDraft);
  const [errors, setErrors] = useState<{ componentId?: string; amount?: string; effectiveFrom?: string }>({});
  const [ending, setEnding] = useState<StructureLine | null>(null);
  const effectiveFrom = draft.effectiveFrom ?? suggestedFrom(draft.componentId, lines.data, joiningDate, runMonth);

  async function onAdd(form: HTMLFormElement) {
    const component = components.data?.find((c) => c.id === draft.componentId);
    const amount = draft.amount.trim() === '' ? NaN : Number(draft.amount);
    const next: typeof errors = {};
    if (!component) next.componentId = 'Pick a component';
    if (Number.isNaN(amount) || amount < 0) next.amount = 'Type the amount';
    else if (amount === 0 && component?.type === 'DEDUCTION') next.amount = 'A deduction must be more than 0';
    const dateProblem = effectiveFrom ? yearProblem(effectiveFrom, FIRST_PAYROLL_YEAR) : 'Choose the first day it is paid';
    if (dateProblem) next.effectiveFrom = dateProblem;
    Object.assign(next, unfinishedInputs(form));
    setErrors(next);
    if (!component || Object.keys(next).length > 0) return;
    try {
      const saved = await addLine.mutateAsync({ componentId: draft.componentId, amount, effectiveFrom });
      // It ends by itself when a planned amount follows.
      const until = saved?.effectiveTo ? ` to ${formatDate(saved.effectiveTo)}, when the next amount follows` : '';
      showActionSuccess({ message: `${component.name} set from ${formatDate(effectiveFrom)}${until}` });
      setDraft(emptyDraft);
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not set the pay line') });
    }
  }

  return (
    <>
      <QueryState
        query={lines}
        what="pay lines"
        empty={<p className="text-sm text-muted-foreground">{canManage ? 'No pay lines yet. Add the earnings and deductions below.' : 'No pay lines yet.'}</p>}
      >
        {(rows) => (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Component</TableHead>
                <TableHead>Type</TableHead>
                <TableHead className="text-right" data-mobile-cell="amount">Amount</TableHead>
                <TableHead>From</TableHead>
                <TableHead>Last day</TableHead>
                <TableHead>When</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((l) => (
                <TableRow key={l.id} data-testid={`pay-line-${l.id}`}>
                  <TableCell className="text-sm font-medium">{l.component.name} <span className="ml-1 text-xs text-muted-foreground">{l.component.code}</span></TableCell>
                  <TableCell><Badge variant={l.component.type === 'EARNING' ? 'default' : 'secondary'}>{l.component.type === 'EARNING' ? 'Earning' : 'Deduction'}</Badge></TableCell>
                  <TableCell className="text-right text-sm tabular-nums">{money(l.amount)}{l.payType === 'HOURLY' ? <span className="text-muted-foreground"> per hour</span> : null}</TableCell>
                  <TableCell className="whitespace-nowrap text-sm">{formatDate(l.effectiveFrom)}</TableCell>
                  <TableCell className="whitespace-nowrap text-sm">{l.effectiveTo ? formatDate(l.effectiveTo) : 'No end'}</TableCell>
                  <TableCell><Badge variant={l.state === 'CURRENT' ? 'secondary' : 'outline'}>{STATE_LABEL[l.state]}</Badge></TableCell>
                  <TableCell className="text-right">
                    {l.state === 'ENDED' || !canManage ? null : (
                      <Button variant="ghost" size="sm" aria-label={`Remove ${l.component.name} from ${formatDate(l.effectiveFrom)}`} onClick={() => setEnding(l)}>
                        Remove
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </QueryState>
      {canManage ? <form
        className="flex flex-wrap items-start gap-3 border-t pt-4 max-md:grid max-md:grid-cols-2 max-md:[&>*]:min-w-0 max-md:[&>button]:col-span-2"
        noValidate
        onSubmit={(e) => { e.preventDefault(); void onAdd(e.currentTarget); }}
      >
        <LabelledField label="Component" error={errors.componentId}>
          {(control) => (
            <Select value={draft.componentId} onValueChange={(v) => setDraft({ ...draft, componentId: v })}>
              <SelectTrigger {...control} className="w-56 max-md:w-full"><SelectValue placeholder="Pick one" /></SelectTrigger>
              <SelectContent>
                {(components.data ?? []).filter((c) => c.isActive).map((c) => (
                  <SelectItem key={c.id} value={c.id}>{c.name} ({c.type === 'EARNING' ? 'earning' : 'deduction'})</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </LabelledField>
        <LabelledField label={hourly ? 'Amount per hour' : 'Amount per month'} error={errors.amount}>
          {(control) => <Input {...control} className="w-36 max-md:w-full" name="amount" type="number" min="0" step="0.01" value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} />}
        </LabelledField>
        <LabelledField label="From" className="max-w-56" hint="The first day it is paid. An older amount of the same component stops the day before." error={errors.effectiveFrom}>
          {(control) => <Input {...control} required className="w-40 max-md:w-full" name="effectiveFrom" type="date" value={effectiveFrom} onChange={(e) => setDraft({ ...draft, effectiveFrom: e.target.value })} />}
        </LabelledField>
        <Button type="submit" className="sm:mt-5" loading={addLine.isPending} loadingLabel="Setting…">Set pay line</Button>
      </form> : null}
      {components.isError ? (
        <QueryErrorLine error={components.error} what="salary components" onRetry={() => void components.refetch()} />
      ) : null}
      {ending ? <EndPayLineDialog line={ending} employeeName={employeeName} onClose={() => setEnding(null)} /> : null}
    </>
  );
}
