import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { DOMAIN_LABELS, IN_FLIGHT, useCancelImport, useConfirmImport, useImport, useSelectSheet, type ImportDetail, type ImportStatus } from '@/api/imports';
import { apiError } from '@/api/onboarding';
import { AppLayout } from '@/components/AppLayout';
import { ConfirmDialog, LoadingSkeleton, PageHeader } from '@/components/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { AlertTriangle, ArrowLeft, CheckCircle2 } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { MappingEditor } from '@/features/imports/MappingEditor';
import { RollbackDialog } from '@/features/imports/RollbackDialog';
import { ValidationPreview } from '@/features/imports/ValidationPreview';
import { ImportStatusBadge, ProgressBar, formatBytes, formatDateTime } from '@/features/onboarding/shared';
import { getApiErrorMessage } from '@/lib/api-error';
import { useAuthStore } from '@/store/authStore';

const STAGES: { label: string; statuses: ImportStatus[] }[] = [
  { label: 'Upload', statuses: ['DRAFT', 'UPLOADED'] },
  { label: 'Map columns', statuses: ['MAPPING_REQUIRED'] },
  { label: 'Validate', statuses: ['VALIDATING', 'VALIDATION_FAILED', 'READY_TO_IMPORT'] },
  { label: 'Import', statuses: ['IMPORTING', 'FAILED'] },
  { label: 'Done', statuses: ['COMPLETED', 'COMPLETED_WITH_WARNINGS', 'ROLLBACK_PENDING', 'ROLLED_BACK'] },
];

function Stages({ status }: { status: ImportStatus }) {
  const current = STAGES.findIndex((s) => s.statuses.includes(status));
  if (status === 'CANCELLED') return null;
  return (
    <ol className="flex flex-wrap gap-2 text-xs max-md:gap-1.5 max-md:[&>li]:px-2.5" aria-label="Import progress">
      {STAGES.map((s, i) => (
        <li key={s.label} aria-current={i === current ? 'step' : undefined} className={`flex items-center gap-1 rounded-full border px-3 py-1 ${i < current ? 'border-green-300 text-green-700 dark:text-green-400' : i === current ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground'}`}>
          {i < current && <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />}
          {s.label}
        </li>
      ))}
    </ol>
  );
}

/** One import from upload to rollback. Polls the server while the worker is busy. */
export function ImportDetailPage() {
  const { id = '' } = useParams();
  const { data: job, isLoading, error, refetch } = useImport(id);
  const user = useAuthStore((s) => s.user);
  const has = (p: string) => !!user?.permissions?.some((x) => x === '*' || x === p);
  const canWrite = has('data_import:write');
  const canRollback = has('data_import:rollback');
  const [remapping, setRemapping] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [skipInvalid, setSkipInvalid] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [rollingBack, setRollingBack] = useState(false);
  const confirm = useConfirmImport(id);
  const cancel = useCancelImport(id);

  if (isLoading) {
    return (
      <AppLayout>
        <LoadingSkeleton />
      </AppLayout>
    );
  }
  if (error || !job) {
    return (
      <AppLayout>
        <PageHeader title="Import" />
        <div role="alert" className="space-y-2">
          <p className="text-sm text-destructive">{getApiErrorMessage(error, 'Import not found')}</p>
          <Button asChild variant="outline">
            <Link to="/imports">Back to imports</Link>
          </Button>
        </div>
      </AppLayout>
    );
  }

  const strict = job.domainDefinition.strict;
  const hasInvalid = job.counts.invalid + job.counts.duplicate > 0;
  const canConfirm =
    canWrite &&
    (job.status === 'READY_TO_IMPORT' || ((job.status === 'VALIDATION_FAILED' || job.status === 'FAILED') && !strict && job.counts.critical === 0 && job.counts.valid > 0) || (job.status === 'FAILED' && !hasInvalid && !!job.validatedAt));
  const needsSkip = hasInvalid && !strict;
  const cancellable = canWrite && ['DRAFT', 'UPLOADED', 'MAPPING_REQUIRED', 'VALIDATING', 'VALIDATION_FAILED', 'READY_TO_IMPORT', 'FAILED'].includes(job.status);
  const showMapping = canWrite && job.headers && (job.status === 'MAPPING_REQUIRED' || (remapping && ['VALIDATION_FAILED', 'READY_TO_IMPORT', 'FAILED'].includes(job.status)));
  const showPreview = !showMapping && ['VALIDATION_FAILED', 'READY_TO_IMPORT', 'FAILED', 'COMPLETED', 'COMPLETED_WITH_WARNINGS', 'ROLLED_BACK', 'ROLLBACK_PENDING', 'IMPORTING'].includes(job.status) && !!job.validatedAt;

  const doConfirm = async () => {
    try {
      await confirm.mutateAsync({ skipInvalidRows: needsSkip ? skipInvalid : undefined });
      toast.success('Import confirmed; writing records');
      setConfirming(false);
    } catch (err) {
      toast.error(apiError(err).message ?? getApiErrorMessage(err, 'Could not confirm the import'));
      setConfirming(false);
      refetch();
    }
  };

  const doCancel = async () => {
    try {
      await cancel.mutateAsync();
      toast.success('Import cancelled');
    } catch (err) {
      toast.error(apiError(err).message ?? getApiErrorMessage(err, 'Could not cancel'));
    } finally {
      setCancelling(false);
    }
  };

  return (
    <AppLayout>
      <PageHeader title={job.fileName} description={`${DOMAIN_LABELS[job.domain]} import · ${formatBytes(job.fileSize)} · uploaded ${formatDateTime(job.createdAt)}${job.users[job.createdBy] ? ` by ${job.users[job.createdBy]}` : ''}`} className="max-md:wrap-anywhere">
        <Button asChild variant="ghost">
          <Link to="/imports">
            <ArrowLeft /> All imports
          </Link>
        </Button>
      </PageHeader>

      <div className="space-y-6">
        <Card>
          <CardContent className="flex flex-col gap-3 py-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <ImportStatusBadge status={job.status} />
                {job.stage && <span className="text-sm text-muted-foreground">{job.stage}</span>}
              </div>
              <div className="flex flex-wrap gap-2 max-md:w-full max-md:[&>button]:flex-1">
                {canWrite && job.headers && ['VALIDATION_FAILED', 'READY_TO_IMPORT', 'FAILED'].includes(job.status) && (
                  <Button variant="outline" size="sm" onClick={() => setRemapping((r) => !r)}>
                    {remapping ? 'Back to results' : 'Change mapping'}
                  </Button>
                )}
                {cancellable && (
                  <Button variant="ghost" size="sm" onClick={() => setCancelling(true)}>
                    Cancel import
                  </Button>
                )}
                {canConfirm && !showMapping && (
                  <Button size="sm" onClick={() => setConfirming(true)}>
                    {job.status === 'FAILED' ? 'Retry import' : 'Confirm import'}
                  </Button>
                )}
                {canRollback && ['COMPLETED', 'COMPLETED_WITH_WARNINGS'].includes(job.status) && !job.rollback && (
                  <Button size="sm" variant="destructive" onClick={() => setRollingBack(true)}>
                    Roll back
                  </Button>
                )}
              </div>
            </div>
            <Stages status={job.status} />
            {IN_FLIGHT.includes(job.status) && <ProgressBar value={job.progress.done} max={job.progress.total} label={job.stage ?? 'Working'} />}
            {job.error && (
              <p role="alert" className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> <span>{job.error.message}</span>
              </p>
            )}
            {job.status === 'VALIDATION_FAILED' && (
              <p className="text-sm text-muted-foreground">
                {strict
                  ? 'This import is all-or-nothing: fix every error in your file and upload it again (or change the mapping).'
                  : job.counts.valid > 0 && job.counts.critical === 0
                    ? 'Fix the errors and upload again, or import only the valid rows: the skipped ones stay listed in the report.'
                    : 'Fix the errors in your file and upload it again.'}
              </p>
            )}
          </CardContent>
        </Card>

        {job.status === 'UPLOADED' && canWrite && <SheetPicker job={job} />}

        {showMapping && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Map your columns</CardTitle>
              <CardDescription>
                Sheet “{job.sheetName}”, headers on row {job.headerRow}, {job.counts.total} data rows.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <MappingEditor key={job.id + job.updatedAt} job={job} onSaved={() => setRemapping(false)} />
            </CardContent>
          </Card>
        )}

        {(job.status === 'COMPLETED' || job.status === 'COMPLETED_WITH_WARNINGS' || job.status === 'ROLLED_BACK') && <Summary job={job} />}

        {showPreview && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Validation results</CardTitle>
              <CardDescription>Checked against your current data {formatDateTime(job.validatedAt)}.</CardDescription>
            </CardHeader>
            <CardContent>
              <ValidationPreview job={job} />
            </CardContent>
          </Card>
        )}
      </div>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Import these records?"
        description={
          <span className="block space-y-2">
            <span className="block">
              {job.counts.valid.toLocaleString()} new {job.counts.valid === 1 ? 'record' : 'records'} ({DOMAIN_LABELS[job.domain].toLowerCase()}) will be written in one transaction: all of them or none.
              {job.domain === 'OPENING_STOCK' && ' Each is posted to the stock ledger as an opening movement.'}
              {job.domain === 'OPENING_BALANCES' && ' Each is posted as a balanced opening journal.'}
            </span>
            {needsSkip && (
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" aria-label="Skip the rows with errors" checked={skipInvalid} onChange={(e) => setSkipInvalid(e.target.checked)} />
                <span>Skip the {(job.counts.invalid + job.counts.duplicate).toLocaleString()} row(s) with errors. They are not imported and stay in the error report.</span>
              </label>
            )}
            <span className="block text-xs text-muted-foreground">This counts as one import against your monthly allowance. You can roll it back afterwards.</span>
          </span>
        }
        confirmLabel="Import"
        loading={confirm.isPending}
        onConfirm={() => {
          if (needsSkip && !skipInvalid) {
            toast.error('Tick the box to skip the rows with errors, or fix them first.');
            return;
          }
          void doConfirm();
        }}
      />
      <ConfirmDialog
        open={cancelling}
        onOpenChange={setCancelling}
        title="Cancel this import?"
        description="Nothing has been written. The uploaded file is deleted and the import cannot be resumed."
        confirmLabel="Cancel import"
        cancelLabel="Keep it"
        variant="destructive"
        loading={cancel.isPending}
        onConfirm={doCancel}
      />
      <RollbackDialog job={job} open={rollingBack} onClose={() => setRollingBack(false)} />
    </AppLayout>
  );
}

function SheetPicker({ job }: { job: ImportDetail }) {
  const sheets = job.sheets ?? [];
  const [sheetName, setSheetName] = useState(sheets[0]?.name ?? '');
  const [headerRow, setHeaderRow] = useState<number | ''>('');
  const select = useSelectSheet(job.id);
  const sheet = sheets.find((s) => s.name === sheetName);

  const submit = async () => {
    try {
      await select.mutateAsync({ sheetName, headerRow: headerRow === '' ? undefined : headerRow });
    } catch (err) {
      toast.error(apiError(err).message ?? getApiErrorMessage(err, 'Could not read that sheet'));
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Choose a sheet</CardTitle>
        <CardDescription>The workbook has {sheets.length} sheets. Pick the one with your data and, if it has title rows, the row holding the column headers.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="sheet">Sheet</Label>
            <select id="sheet" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={sheetName} onChange={(e) => setSheetName(e.target.value)}>
              {sheets.map((s) => (
                <option key={s.name} value={s.name}>
                  {s.name} ({s.rowCount} rows)
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="header-row">Header row (leave blank to detect)</Label>
            <Input id="header-row" type="number" min={1} max={50} value={headerRow} onChange={(e) => setHeaderRow(e.target.value === '' ? '' : Number(e.target.value))} />
          </div>
        </div>
        {sheet && sheet.preview.length > 0 && (
          <div className="relative overflow-x-auto rounded border">
            <table className="w-full text-xs" data-mobile="scroll">
              <tbody>
                {sheet.preview.map((row, i) => (
                  <tr key={i} className={`border-t ${headerRow === i + 1 ? 'bg-primary/10 font-medium' : ''}`}>
                    <th scope="row" className="w-10 p-1 text-right text-muted-foreground">{i + 1}</th>
                    {row.slice(0, 12).map((cell, j) => (
                      <td key={j} className="max-w-[140px] truncate p-1">{cell}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex justify-end max-md:[&>button]:w-full">
          <Button onClick={submit} disabled={!sheetName || select.isPending}>
            {select.isPending ? 'Reading…' : 'Use this sheet'}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function Summary({ job }: { job: ImportDetail }) {
  const reconciliation = job.reconciliation ?? {};
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          Import summary
          {job.rollback ? <Badge variant="secondary">Rolled back</Badge> : <Badge variant="success">Written</Badge>}
        </CardTitle>
        <CardDescription>
          Completed {formatDateTime(job.completedAt)}
          {job.confirmedBy && job.users[job.confirmedBy] ? `, confirmed by ${job.users[job.confirmedBy]}` : ''}.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-md border p-3">
            <dt className="text-xs text-muted-foreground">Imported</dt>
            <dd className="text-xl font-semibold">{job.counts.committed.toLocaleString()}</dd>
          </div>
          <div className="rounded-md border p-3">
            <dt className="text-xs text-muted-foreground">Skipped</dt>
            <dd className="text-xl font-semibold">{job.counts.skipped.toLocaleString()}</dd>
          </div>
          {job.records.map((r) => (
            <div key={r.entityType + r.operation} className="rounded-md border p-3">
              <dt className="text-xs text-muted-foreground">
                {r.entityType} {r.operation.toLowerCase()}
              </dt>
              <dd className="text-xl font-semibold">{r.count.toLocaleString()}</dd>
            </div>
          ))}
        </dl>
        {Object.keys(reconciliation).length > 0 && (
          <div>
            <h3 className="font-medium">Reconciliation</h3>
            <dl className="mt-1 grid gap-x-6 gap-y-1 sm:grid-cols-2">
              {Object.entries(reconciliation).map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4 border-b py-1">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="text-right font-mono text-xs">{typeof v === 'object' ? JSON.stringify(v) : String(v)}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}
        {job.rollback && (
          <p className="rounded-md border p-3">
            Rolled back {formatDateTime(job.rollback.createdAt)}
            {job.users[job.rollback.requestedBy] ? ` by ${job.users[job.rollback.requestedBy]}` : ''}: {job.rollback.reason}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export default ImportDetailPage;
