import { useState } from 'react';
import { toast } from 'sonner';
import { Calculator, Plus } from '@/components/ui/icons';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader, ConfirmDialog } from '@/components/shared';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/lib/permissions';
import { getApiErrorMessage } from '@/lib/api-error';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { useEmployees, type Employee } from '@/hooks/use-employees';
import {
  useAddPayslipLine,
  useAddStructureLine,
  useApprovePayrollRun,
  useCreatePayrollRun,
  useCreateSalaryComponent,
  useEmployeeStructure,
  useGeneratePayroll,
  usePayPayrollRun,
  usePayrollRun,
  usePayrollRuns,
  useReviewPayrollRun,
  useRemoveStructureLine,
  useSalaryComponents,
  useUpdateSalaryComponent,
  type PayrollRun,
  type SalaryComponent,
} from '@/hooks/use-payroll';

const STATUS_LABEL: Record<PayrollRun['status'], string> = {
  DRAFT: 'Draft',
  REVIEW: 'In review',
  APPROVED: 'Approved',
  PAID: 'Paid',
};

const now = new Date();
const CURRENT_YEAR = now.getFullYear();
const CURRENT_MONTH = now.getMonth() + 1;

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function money(value: string | number | null | undefined) {
  if (value === null || value === undefined || value === '') return '—';
  return Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

function statusVariant(status: PayrollRun['status']): 'default' | 'secondary' | 'outline' | 'destructive' {
  if (status === 'PAID') return 'default';
  if (status === 'APPROVED') return 'secondary';
  return 'outline';
}

export function PayrollPage() {
  return (
    <AppLayout>
      <div className="workspace-page space-y-4 p-4 max-md:p-0 sm:p-6">
        <PageHeader
          title="Payroll"
          description="Pay structures, the salary components they are made of, and the monthly runs that pay them."
        />
        <Tabs defaultValue="runs">
          <TabsList>
            <TabsTrigger value="runs">Runs</TabsTrigger>
            <TabsTrigger value="structures">Pay structures</TabsTrigger>
            <TabsTrigger value="components">Components</TabsTrigger>
          </TabsList>
          <TabsContent value="runs"><RunsTab /></TabsContent>
          <TabsContent value="structures"><StructuresTab /></TabsContent>
          <TabsContent value="components"><ComponentsTab /></TabsContent>
        </Tabs>
      </div>
    </AppLayout>
  );
}

export default PayrollPage;

// ── Runs tab ─────────────────────────────────────────────────────────────────────

function RunsTab() {
  const user = useAuthStore((s) => s.user);
  const canApprove = hasPermission(user, 'accounting:approve');
  const canPost = hasPermission(user, 'accounting:post');
  const { data: runs = [], isLoading } = usePayrollRuns();
  const createRun = useCreatePayrollRun();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [year, setYear] = useState(String(CURRENT_YEAR));
  const [month, setMonth] = useState(String(CURRENT_MONTH));
  const [opening, setOpening] = useState(false);
  const [payTarget, setPayTarget] = useState<PayrollRun | null>(null);

  const run = usePayrollRun(selectedId ?? '', !!selectedId);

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
              <Label className="text-xs text-muted-foreground">Month</Label>
              <Select value={month} onValueChange={setMonth}>
                <SelectTrigger className="w-40 max-md:w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {MONTH_NAMES.map((name, index) => (
                    <SelectItem key={name} value={String(index + 1)}>{name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Year</Label>
              <Select value={year} onValueChange={setYear}>
                <SelectTrigger className="w-28 max-md:w-full"><SelectValue /></SelectTrigger>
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

          {isLoading ? (
            <p className="text-sm text-muted-foreground">Loading runs…</p>
          ) : runs.length === 0 ? (
            <p className="text-sm text-muted-foreground">No runs yet. Start your first run for a month.</p>
          ) : (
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
                {runs.map((r) => (
                  <TableRow
                    key={r.id}
                    data-testid={`payroll-run-${r.periodYear}-${r.periodMonth}`}
                    className={cn(selectedId === r.id && 'bg-accent')}
                  >
                    <TableCell className="text-sm font-medium">{MONTH_NAMES[r.periodMonth - 1]} {r.periodYear}</TableCell>
                    <TableCell><Badge variant={statusVariant(r.status)}>{STATUS_LABEL[r.status]}</Badge></TableCell>
                    <TableCell className="text-right text-sm tabular-nums">{r.employeeCount ?? '—'}</TableCell>
                    <TableCell className="text-right text-sm tabular-nums">{money(r.grossTotal)}</TableCell>
                    <TableCell className="text-right text-sm tabular-nums">{money(r.netTotal)}</TableCell>
                    <TableCell className="text-right">
                      <Button variant="outline" size="sm" onClick={() => setSelectedId(r.id)}>
                        <Calculator className="h-4 w-4" aria-hidden="true" />
                        Open
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {selectedId && run.data && (
        <RunDetail run={run.data} canApprove={canApprove} canPost={canPost}
          onClose={() => setSelectedId(null)} onReadyToPay={(target) => setPayTarget(target)} />
      )}

      <PayDialog run={payTarget} onDone={() => setPayTarget(null)} />
    </div>
  );
}

function RunDetail({
  run,
  canApprove,
  canPost,
  onClose,
  onReadyToPay,
}: {
  run: PayrollRun;
  canApprove: boolean;
  canPost: boolean;
  onClose: () => void;
  onReadyToPay: (run: PayrollRun) => void;
}) {
  const generate = useGeneratePayroll();
  const review = useReviewPayrollRun();
  const approve = useApprovePayrollRun();
  const line = useAddPayslipLine(run.id);
  const [newLine, setNewLine] = useState<{ payslipId: string; amount: string; name: string }>({ payslipId: '', amount: '', name: '' });

  async function act(fn: () => Promise<unknown>, success: string) {
    try {
      await fn();
      showActionSuccess({ message: success });
      return true;
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'That did not go through') });
      return false;
    }
  }

  const editable = run.status === 'DRAFT' || run.status === 'REVIEW';

  return (
    <Card data-testid={`run-detail-${run.periodYear}-${run.periodMonth}`}>
      <CardHeader className="flex-row items-center justify-between space-y-0 max-md:flex-col max-md:items-stretch max-md:gap-3">
        <CardTitle className="text-base">{MONTH_NAMES[run.periodMonth - 1]} {run.periodYear} · {STATUS_LABEL[run.status]}</CardTitle>
        <div className="flex items-center gap-2 max-md:flex-wrap max-md:[&>button]:flex-1">
          {(run.status === 'DRAFT' || run.status === 'REVIEW') && (
            <Button size="sm" variant="outline" onClick={() => void act(() => generate.mutateAsync(run.id), 'Payslips built')} loading={generate.isPending} loadingLabel="Building…">
              {generate.isPending ? 'Building…' : 'Build payslips'}
            </Button>
          )}
          {run.status === 'DRAFT' && (
            <Button size="sm" onClick={() => void act(() => review.mutateAsync(run.id), 'Sent for review')}>
              Send for review
            </Button>
          )}
          {run.status === 'REVIEW' && canApprove && (
            <Button size="sm" onClick={() => void act(() => approve.mutateAsync(run.id), 'Run approved')}>
              Approve
            </Button>
          )}
          {run.status === 'APPROVED' && canPost && (
            <Button size="sm" onClick={() => onReadyToPay(run)}>Pay the run</Button>
          )}
          <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {run.payslips?.length ? (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Employee</TableHead>
                  <TableHead className="text-right">Gross</TableHead>
                  <TableHead className="text-right">Deductions</TableHead>
                  <TableHead className="text-right" data-mobile-cell="amount">Net</TableHead>
                  <TableHead data-mobile-cell="wide">Lines</TableHead>
                  {editable && <TableHead className="text-right">Adjust</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {run.payslips.map((ps) => (
                  <TableRow key={ps.id}>
                    <TableCell className="text-sm">
                      <span className="font-medium">{ps.employee.name}</span>
                      <span className="ml-2 text-xs text-muted-foreground">{ps.employee.employeeCode}</span>
                    </TableCell>
                    <TableCell className="text-right text-sm tabular-nums">{money(ps.gross)}</TableCell>
                    <TableCell className="text-right text-sm tabular-nums">{money(ps.deductions)}</TableCell>
                    <TableCell className="text-right text-sm font-medium tabular-nums">{money(ps.net)}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {ps.lines.map((l) => `${l.name} ${Number(l.amount).toLocaleString('en-IN')}`).join(' · ')}
                    </TableCell>
                    {editable && (
                      <TableCell className="text-right">
                        <Button variant="ghost" size="sm" onClick={() => setNewLine({ payslipId: ps.id, amount: '', name: '' })}>
                          + line
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No payslips yet. Build them from pay structures.</p>
        )}
        {newLine.payslipId && (
          <form
            className="flex flex-wrap items-end gap-2 border-t pt-3 max-md:grid max-md:grid-cols-2 max-md:[&>*]:min-w-0"
            onSubmit={(e) => {
              e.preventDefault();
              const amount = Number(newLine.amount);
              if (!newLine.name.trim() || !(amount > 0)) {
                toast.error('A line needs a name and a positive amount');
                return;
              }
              void act(
                () => line.mutateAsync({ payslipId: newLine.payslipId, payload: { name: newLine.name.trim(), type: 'DEDUCTION', amount } }),
                'Line added',
              ).then((saved) => {
                if (saved) setNewLine({ payslipId: '', amount: '', name: '' });
              });
            }}
          >
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Line name</Label>
              <Input className="w-48 max-md:w-full" value={newLine.name} onChange={(e) => setNewLine({ ...newLine, name: e.target.value })} placeholder="Advance recovery" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">Amount</Label>
              <Input className="w-32 max-md:w-full" type="number" min="0.01" step="0.01" value={newLine.amount} onChange={(e) => setNewLine({ ...newLine, amount: e.target.value })} />
            </div>
            <Button type="submit" size="sm" variant="outline" loading={line.isPending} loadingLabel="Adding…">Add line</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setNewLine({ payslipId: '', amount: '', name: '' })}>Cancel</Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

function PayDialog({ run, onDone }: { run: PayrollRun | null; onDone: () => void }) {
  const pay = usePayPayrollRun();
  const [reference, setReference] = useState('');
  if (!run) return null;
  return (
    <ConfirmDialog
      open={!!run}
      onOpenChange={(open) => { if (!open) onDone(); }}
      title={`Pay the ${MONTH_NAMES[run.periodMonth - 1]} ${run.periodYear} run?`}
      description={`The net of ${money(run.netTotal)} leaves the bank and the run closes for good. The reference goes on the record.`}
      confirmLabel="Mark paid"
      loading={pay.isPending}
      onConfirm={() => {
        void (async () => {
          try {
            await pay.mutateAsync({ runId: run.id, paymentReference: reference });
            showActionSuccess({ message: 'Run paid' });
            setReference('');
            onDone();
          } catch (err: unknown) {
            showActionError({ message: getApiErrorMessage(err, 'Could not mark the run paid') });
          }
        })();
      }}
    />
  );
}

// ── Pay structures tab ───────────────────────────────────────────────────────────

function StructuresTab() {
  const { data: employees = [] } = useEmployees({ state: 'active' });
  const { data: components = [] } = useSalaryComponents();
  const [employeeId, setEmployeeId] = useState('');
  const { data: lines = [] } = useEmployeeStructure(employeeId);
  const addLine = useAddStructureLine(employeeId);
  const removeLine = useRemoveStructureLine(employeeId);
  const [draft, setDraft] = useState({ componentId: '', amount: '', effectiveFrom: '' });

  async function onAdd() {
    const amount = Number(draft.amount);
    if (!draft.componentId || !(amount > 0)) {
      toast.error('Pick a component and type a positive amount');
      return;
    }
    try {
      await addLine.mutateAsync({
        componentId: draft.componentId,
        amount,
        effectiveFrom: draft.effectiveFrom || undefined,
      });
      showActionSuccess({ message: 'Pay line set' });
      setDraft({ componentId: '', amount: '', effectiveFrom: '' });
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not set the pay line') });
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="text-base">What each employee is paid</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <div className="max-w-md space-y-1">
          <Label className="text-xs text-muted-foreground">Employee</Label>
          <Select value={employeeId || 'none'} onValueChange={(v) => setEmployeeId(v === 'none' ? '' : v)}>
            <SelectTrigger><SelectValue placeholder="Pick an employee" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Pick an employee</SelectItem>
              {employees.map((e: Employee) => (
                <SelectItem key={e.id} value={e.id}>{e.name} · {e.employeeCode}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {employeeId && (
          <>
            {lines.length === 0 ? (
              <p className="text-sm text-muted-foreground">No pay lines yet. Add the earnings and deductions below.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Component</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead className="text-right" data-mobile-cell="amount">Amount</TableHead>
                    <TableHead>From</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {lines.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell className="text-sm font-medium">{l.component.name} <span className="ml-1 text-xs text-muted-foreground">{l.component.code}</span></TableCell>
                      <TableCell><Badge variant={l.component.type === 'EARNING' ? 'default' : 'secondary'}>{l.component.type === 'EARNING' ? 'Earning' : 'Deduction'}</Badge></TableCell>
                      <TableCell className="text-right text-sm tabular-nums">{money(l.amount)}</TableCell>
                      <TableCell className="text-sm">{String(l.effectiveFrom).slice(0, 10)}</TableCell>
                      <TableCell className="text-right">
                        <Button variant="ghost" size="sm" onClick={() => void removeLine.mutateAsync(l.id).catch((err: unknown) => showActionError({ message: getApiErrorMessage(err, 'Could not remove the line') }))}>
                          Remove
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            <form
              className="flex flex-wrap items-end gap-2 border-t pt-4 max-md:grid max-md:grid-cols-2 max-md:[&>*]:min-w-0 max-md:[&>button]:col-span-2"
              onSubmit={(e) => { e.preventDefault(); void onAdd(); }}
            >
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">Component</Label>
                <Select value={draft.componentId} onValueChange={(v) => setDraft({ ...draft, componentId: v })}>
                  <SelectTrigger className="w-48 max-md:w-full"><SelectValue placeholder="Pick one" /></SelectTrigger>
                  <SelectContent>
                    {components.filter((c) => c.isActive).map((c) => (
                      <SelectItem key={c.id} value={c.id}>{c.name} ({c.type === 'EARNING' ? 'earning' : 'deduction'})</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">Amount</Label>
                <Input className="w-32 max-md:w-full" type="number" min="0" step="0.01" value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">From (optional)</Label>
                <Input className="w-40 max-md:w-full" type="date" value={draft.effectiveFrom} onChange={(e) => setDraft({ ...draft, effectiveFrom: e.target.value })} />
              </div>
              <Button type="submit" loading={addLine.isPending} loadingLabel="Setting…">Set pay line</Button>
            </form>
          </>
        )}
      </CardContent>
    </Card>
  );
}

// ── Components tab ───────────────────────────────────────────────────────────────

function ComponentsTab() {
  const { data: components = [], isLoading } = useSalaryComponents();
  const create = useCreateSalaryComponent();
  const update = useUpdateSalaryComponent();
  const [draft, setDraft] = useState({ code: '', name: '', type: 'EARNING' as SalaryComponent['type'], isStatutory: false });

  async function onAdd() {
    if (!draft.code.trim() || !draft.name.trim()) {
      toast.error('A component needs a code and a name');
      return;
    }
    try {
      await create.mutateAsync({
        code: draft.code.trim().toUpperCase(),
        name: draft.name.trim(),
        type: draft.type,
        isStatutory: draft.isStatutory,
      });
      showActionSuccess({ message: 'Component added' });
      setDraft({ code: '', name: '', type: 'EARNING', isStatutory: false });
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not add the component') });
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3"><CardTitle className="text-base">Salary components</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : components.length === 0 ? (
          <p className="text-sm text-muted-foreground">No components yet. Add basic pay, allowances and deductions below.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Code</TableHead>
                <TableHead data-mobile-cell="title">Name</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Statutory</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {components.map((c) => (
                <TableRow key={c.id} data-testid={`component-${c.code}`} className={cn(!c.isActive && 'opacity-60')}>
                  <TableCell className="font-mono text-xs">{c.code}</TableCell>
                  <TableCell className="text-sm font-medium">{c.name}</TableCell>
                  <TableCell><Badge variant={c.type === 'EARNING' ? 'default' : 'secondary'}>{c.type === 'EARNING' ? 'Earning' : 'Deduction'}</Badge></TableCell>
                  <TableCell className="text-sm">{c.isStatutory ? 'Yes' : '—'}</TableCell>
                  <TableCell className="text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        void update.mutateAsync({ id: c.id, payload: { isActive: !c.isActive } })
                          .then(() => showActionSuccess({ message: c.isActive ? 'Component archived' : 'Component restored' }))
                          .catch((err: unknown) => showActionError({ message: getApiErrorMessage(err, 'Could not change the component') }))
                      }
                    >
                      {c.isActive ? 'Archive' : 'Restore'}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <form
          className="flex flex-wrap items-end gap-2 border-t pt-4 max-md:grid max-md:grid-cols-2 max-md:[&>*]:min-w-0 max-md:[&>button]:col-span-2"
          onSubmit={(e) => { e.preventDefault(); void onAdd(); }}
        >
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">Code</Label>
            <Input className="w-28 font-mono uppercase max-md:w-full" value={draft.code} onChange={(e) => setDraft({ ...draft, code: e.target.value.toUpperCase() })} placeholder="HRA" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">Name</Label>
            <Input className="w-52 max-md:w-full" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="House allowance" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">Type</Label>
            <Select value={draft.type} onValueChange={(v) => setDraft({ ...draft, type: v as SalaryComponent['type'] })}>
              <SelectTrigger className="w-40 max-md:w-full"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="EARNING">Earning</SelectItem>
                <SelectItem value="DEDUCTION">Deduction</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <label className="mb-1 flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4" checked={draft.isStatutory} onChange={(e) => setDraft({ ...draft, isStatutory: e.target.checked })} />
            Statutory (PF, ESI, TDS…)
          </label>
          <Button type="submit" loading={create.isPending} loadingLabel="Adding…">
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add component
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
