import { useState } from 'react';
import { toast } from 'sonner';
import { downloadFromApi, useImportIssues, useImportRows, type ImportDetail, type IssueSeverity, type RowStatus } from '@/api/imports';
import { LoadingSkeleton } from '@/components/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Download } from '@/components/ui/icons';
import { SeverityBadge } from '@/features/onboarding/shared';
import { getApiErrorMessage } from '@/lib/api-error';

const ROW_TONE: Record<RowStatus, 'success' | 'destructive' | 'warning' | 'secondary' | 'info'> = {
  VALID: 'success',
  INVALID: 'destructive',
  DUPLICATE: 'warning',
  COMMITTED: 'success',
  SKIPPED: 'secondary',
  PENDING: 'info',
};

function Stat({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className="rounded-md border p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={`text-xl font-semibold ${tone ?? ''}`}>{value.toLocaleString()}</dd>
    </div>
  );
}

/** Validation results: counts, every issue (filterable, paginated) and the rows behind them. */
export function ValidationPreview({ job }: { job: ImportDetail }) {
  const [severity, setSeverity] = useState<IssueSeverity | ''>('');
  const [issueCursors, setIssueCursors] = useState<string[]>([]);
  const [rowStatus, setRowStatus] = useState<RowStatus | ''>('');
  const [rowCursors, setRowCursors] = useState<string[]>([]);
  const issues = useImportIssues(job.id, { severity: severity || undefined, cursor: issueCursors[issueCursors.length - 1] }, true, job.updatedAt);
  const rows = useImportRows(job.id, { status: rowStatus || undefined, cursor: rowCursors[rowCursors.length - 1] }, true, job.updatedAt);
  const headers = job.headers ?? [];
  const c = job.counts;

  const report = (format: 'csv' | 'xlsx') =>
    downloadFromApi(`/imports/${job.id}/error-report?format=${format}`, `import-errors.${format}`).catch((err) => toast.error(getApiErrorMessage(err, 'Download failed')));

  return (
    <div className="space-y-6">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        <Stat label="Total records" value={c.total} />
        <Stat label="Valid" value={c.valid} tone="text-green-700 dark:text-green-400" />
        <Stat label="Invalid" value={c.invalid} tone={c.invalid ? 'text-destructive' : undefined} />
        <Stat label="Duplicates" value={c.duplicate} tone={c.duplicate ? 'text-amber-700 dark:text-amber-300' : undefined} />
        <Stat label="Warnings" value={c.warnings} />
        <Stat label="To be created" value={c.toCreate} />
        <Stat label="To be updated" value={c.toUpdate} />
      </dl>
      <p className="text-xs text-muted-foreground">Imports only create new records; a code that already exists is reported as a duplicate, never overwritten.</p>

      <section aria-labelledby="issues-heading" className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="issues-heading" className="font-semibold">
            Issues
          </h3>
          <div className="flex flex-wrap gap-2">
            <label htmlFor="issue-severity" className="sr-only">
              Severity
            </label>
            <select id="issue-severity" className="h-9 rounded-md border bg-background px-2 text-sm" value={severity} onChange={(e) => { setSeverity(e.target.value as IssueSeverity | ''); setIssueCursors([]); }}>
              <option value="">All severities</option>
              <option value="CRITICAL">Critical</option>
              <option value="ERROR">Errors</option>
              <option value="WARNING">Warnings</option>
              <option value="INFO">Information</option>
            </select>
            <Button size="sm" variant="outline" onClick={() => report('csv')}>
              <Download /> Errors (CSV)
            </Button>
            <Button size="sm" variant="outline" onClick={() => report('xlsx')}>
              <Download /> Errors (Excel)
            </Button>
          </div>
        </div>
        {issues.isLoading ? (
          <LoadingSkeleton rows={3} />
        ) : !issues.data?.items.length ? (
          <p className="text-sm text-muted-foreground">No issues{severity ? ' of this severity' : ''}.</p>
        ) : (
          <>
            <div className="relative overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left">
                  <tr>
                    <th scope="col" className="p-2">Row</th>
                    <th scope="col" className="p-2">Column</th>
                    <th scope="col" className="p-2">Value</th>
                    <th scope="col" className="p-2">Severity</th>
                    <th scope="col" className="p-2">Problem</th>
                    <th scope="col" className="p-2">How to fix</th>
                  </tr>
                </thead>
                <tbody>
                  {issues.data.items.map((i) => (
                    <tr key={i.id} className="border-t align-top">
                      <td className="p-2">{i.rowNumber ?? 'File'}</td>
                      <td className="p-2">{i.column ?? '—'}</td>
                      <td className="max-w-[160px] truncate p-2 font-mono text-xs" title={i.originalValue ?? ''}>{i.originalValue ?? '—'}</td>
                      <td className="p-2"><SeverityBadge severity={i.severity} /></td>
                      <td className="p-2">
                        {i.message}
                        <span className="block text-xs text-muted-foreground">{i.code}</span>
                      </td>
                      <td className="p-2 text-muted-foreground">{i.suggestion ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" disabled={!issueCursors.length} onClick={() => setIssueCursors((x) => x.slice(0, -1))}>Previous</Button>
              <Button size="sm" variant="outline" disabled={!issues.data.meta.hasMore} onClick={() => issues.data?.meta.nextCursor && setIssueCursors((x) => [...x, issues.data!.meta.nextCursor!])}>Next</Button>
            </div>
          </>
        )}
      </section>

      <section aria-labelledby="rows-heading" className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="rows-heading" className="font-semibold">
            Rows
          </h3>
          <label htmlFor="row-status" className="sr-only">
            Row status
          </label>
          <select id="row-status" className="h-9 rounded-md border bg-background px-2 text-sm" value={rowStatus} onChange={(e) => { setRowStatus(e.target.value as RowStatus | ''); setRowCursors([]); }}>
            <option value="">All rows</option>
            <option value="VALID">Valid</option>
            <option value="INVALID">Invalid</option>
            <option value="DUPLICATE">Duplicates</option>
            <option value="COMMITTED">Imported</option>
            <option value="SKIPPED">Skipped</option>
          </select>
        </div>
        {rows.isLoading ? (
          <LoadingSkeleton rows={3} />
        ) : !rows.data?.items.length ? (
          <p className="text-sm text-muted-foreground">No rows to show.</p>
        ) : (
          <>
            <div className="relative overflow-x-auto rounded-lg border">
              <table className="w-full text-xs">
                <thead className="bg-muted/50 text-left">
                  <tr>
                    <th scope="col" className="p-2">Row</th>
                    <th scope="col" className="p-2">Status</th>
                    {headers.map((h, i) => (
                      <th scope="col" key={i} className="whitespace-nowrap p-2">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.data.items.map((r) => (
                    <tr key={r.id} className="border-t align-top">
                      <td className="p-2">{r.rowNumber}</td>
                      <td className="p-2">
                        <Badge variant={ROW_TONE[r.status]}>{r.status.toLowerCase()}</Badge>
                        {r.issues.filter((i) => i.severity === 'ERROR' || i.severity === 'CRITICAL').map((i) => (
                          <span key={i.id} className="mt-1 block text-destructive">{i.message}</span>
                        ))}
                      </td>
                      {headers.map((_, i) => (
                        <td key={i} className="max-w-[160px] truncate p-2" title={r.raw[i] ?? ''}>{r.raw[i] ?? ''}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" disabled={!rowCursors.length} onClick={() => setRowCursors((x) => x.slice(0, -1))}>Previous</Button>
              <Button size="sm" variant="outline" disabled={!rows.data.meta.hasMore} onClick={() => rows.data?.meta.nextCursor && setRowCursors((x) => [...x, rows.data!.meta.nextCursor!])}>Next</Button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
