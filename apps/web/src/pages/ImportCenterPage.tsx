import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  DOMAIN_LABELS,
  STATUS_LABELS,
  downloadFromApi,
  newIdempotencyKey,
  useImportDomains,
  useImportQuota,
  useImports,
  useUploadImport,
  type ImportDomain,
  type ImportStatus,
} from '@/api/imports';
import { apiError } from '@/api/onboarding';
import { useShops } from '@/hooks/use-shops';
import { AppLayout } from '@/components/AppLayout';
import { EmptyState, FormErrorBanner, LoadingSkeleton, PageHeader } from '@/components/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Download, FileSpreadsheet, Upload } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ImportStatusBadge, ProgressBar, formatBytes, formatDateTime } from '@/features/onboarding/shared';
import { getApiErrorMessage } from '@/lib/api-error';
import { rowOpenProps } from '@/lib/row-open';
import { formatRegionalDate } from '@/lib/format-money';
import { useAuthStore } from '@/store/authStore';

const selectClass = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm';
const DATED: ImportDomain[] = ['OPENING_STOCK', 'OPENING_BALANCES'];

/** Import centre: quota, upload, sample files and history. */
export function ImportCenterPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const canWrite = !!user?.permissions?.some((p) => p === '*' || p === 'data_import:write');
  const domains = useImportDomains();
  const quota = useImportQuota();
  const shops = useShops();
  const upload = useUploadImport();

  const [domain, setDomain] = useState<ImportDomain>((params.get('domain') as ImportDomain) || 'PRODUCTS');
  const [file, setFile] = useState<File | null>(null);
  const [key, setKey] = useState(newIdempotencyKey);
  const [shopId, setShopId] = useState('');
  const [effectiveDate, setEffectiveDate] = useState('');
  const [percent, setPercent] = useState<number | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // History filters and cursor pagination.
  const [filterDomain, setFilterDomain] = useState<ImportDomain | ''>('');
  const [filterStatus, setFilterStatus] = useState<ImportStatus | ''>('');
  const [cursors, setCursors] = useState<string[]>([]);
  const history = useImports({ domain: filterDomain || undefined, status: filterStatus || undefined, cursor: cursors[cursors.length - 1] });

  const activeShops = useMemo(() => (shops.data ?? []).filter((s) => s.isActive), [shops.data]);
  useEffect(() => {
    if (!shopId && activeShops.length) setShopId(user?.shopId && activeShops.some((s) => s.id === user.shopId) ? user.shopId : activeShops[0].id);
  }, [activeShops, shopId, user?.shopId]);

  const definition = domains.data?.find((d) => d.domain === domain);
  const allowedInPlan = quota.data ? quota.data.limits.domains.includes(domain) : true;

  const chooseFile = (f: File | null) => {
    setFile(f);
    setFailure(null);
    setPercent(null);
    // A new file is a new operation; retrying the same file keeps its key.
    setKey(newIdempotencyKey());
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!file) return;
    setFailure(null);
    if (quota.data && file.size > quota.data.limits.maxFileBytes) {
      setFailure(`The file is ${formatBytes(file.size)}; your plan allows ${formatBytes(quota.data.limits.maxFileBytes)} per import.`);
      return;
    }
    try {
      const job = await upload.mutateAsync({ domain, file, idempotencyKey: key, defaultShopId: shopId || undefined, effectiveDate: DATED.includes(domain) && effectiveDate ? effectiveDate : undefined, onProgress: setPercent });
      toast.success(job.replayed ? 'This file was already uploaded; opening it.' : 'File uploaded');
      navigate(`/imports/${job.id}`);
    } catch (err) {
      const e = apiError(err);
      setFailure(e.message ?? getApiErrorMessage(err, 'Upload failed'));
      setPercent(null);
    }
  };

  const sample = (format: 'csv' | 'xlsx') =>
    downloadFromApi(`/imports/templates/${domain}?format=${format}`, `${domain.toLowerCase()}-sample.${format}`).catch((err) => toast.error(getApiErrorMessage(err, 'Download failed')));

  return (
    <AppLayout>
      <PageHeader title="Import centre" description="Bring your existing data in from CSV or Excel. Nothing is written until you review the preview and confirm.">
        <Button asChild variant="outline">
          <Link to="/onboarding">Onboarding checklist</Link>
        </Button>
      </PageHeader>

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">New import</CardTitle>
            <CardDescription>{definition?.description ?? 'Choose what to import.'}</CardDescription>
          </CardHeader>
          <CardContent>
            {!canWrite ? (
              <p className="text-sm text-muted-foreground">You can view imports, but running them needs the data import permission.</p>
            ) : (
              <form onSubmit={submit} className="space-y-4">
                {failure && <FormErrorBanner message={failure} />}
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="import-domain">What are you importing?</Label>
                    <select
                      id="import-domain"
                      className={selectClass}
                      value={domain}
                      onChange={(e) => {
                        setDomain(e.target.value as ImportDomain);
                        setParams({ domain: e.target.value });
                      }}
                    >
                      {(domains.data ?? []).map((d) => (
                        <option key={d.domain} value={d.domain} disabled={d.allowed === false}>
                          {d.label}
                          {d.allowed === false ? ' (no permission)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="import-shop">Default store</Label>
                    <select id="import-shop" className={selectClass} value={shopId} onChange={(e) => setShopId(e.target.value)}>
                      {activeShops.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.shopName} ({s.shopNumber})
                        </option>
                      ))}
                    </select>
                    <p className="text-xs text-muted-foreground">Used for rows that do not name a store.</p>
                  </div>
                  {DATED.includes(domain) && (
                    <div className="space-y-1.5">
                      <Label htmlFor="import-date">Opening date</Label>
                      <Input id="import-date" type="date" value={effectiveDate} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setEffectiveDate(e.target.value)} />
                      <p className="text-xs text-muted-foreground">Used for rows without a date; defaults to today.</p>
                    </div>
                  )}
                </div>

                {definition && (
                  <div className="rounded-md border bg-muted/30 p-3 text-sm">
                    <p className="font-medium">Columns</p>
                    <p className="mt-1 text-muted-foreground">
                      Required: {definition.fields.filter((f) => f.required).map((f) => f.label).join(', ')}. Optional: {definition.fields.filter((f) => !f.required).map((f) => f.label).join(', ')}.
                    </p>
                    {definition.dependsOn.length > 0 && <p className="mt-1 text-muted-foreground">Import {definition.dependsOn.map((d) => DOMAIN_LABELS[d].toLowerCase()).join(' and ')} first: rows refer to them.</p>}
                    {definition.strict && <p className="mt-1 text-muted-foreground">All-or-nothing: if any row has an error, nothing is imported.</p>}
                    <div className="mt-2 flex flex-wrap gap-2 max-md:[&>button]:flex-1">
                      <Button type="button" size="sm" variant="ghost" onClick={() => sample('csv')}>
                        <Download /> Sample CSV
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => sample('xlsx')}>
                        <Download /> Sample Excel
                      </Button>
                    </div>
                  </div>
                )}

                <div className="flex flex-col gap-3 rounded-md border border-dashed p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 text-sm">
                    {file ? (
                      <span>
                        <span className="font-medium">{file.name}</span> · {formatBytes(file.size)}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">CSV, XLSX or XLS{quota.data ? `, up to ${formatBytes(quota.data.limits.maxFileBytes)} and ${quota.data.limits.maxRowsPerImport.toLocaleString()} rows` : ''}.</span>
                    )}
                  </div>
                  <input ref={inputRef} type="file" accept=".csv,.xlsx,.xls" className="sr-only" id="import-file" aria-label="Import file" tabIndex={-1} onChange={(e) => chooseFile(e.target.files?.[0] ?? null)} />
                  <Button type="button" variant="outline" onClick={() => inputRef.current?.click()}>
                    <FileSpreadsheet /> {file ? 'Choose another file' : 'Choose file'}
                  </Button>
                </div>

                {percent !== null && upload.isPending && <ProgressBar value={percent} max={100} label="Uploading" />}
                {!allowedInPlan && <p className="text-sm text-amber-700 dark:text-amber-300">This import type is not included in your plan.</p>}
                <div className="flex justify-end max-md:[&>button]:w-full">
                  <Button type="submit" disabled={!file || upload.isPending || !allowedInPlan || !definition || definition.allowed === false}>
                    <Upload /> {upload.isPending ? 'Uploading and checking…' : 'Upload and inspect'}
                  </Button>
                </div>
              </form>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Your import allowance</CardTitle>
            <CardDescription>{quota.data ? `${quota.data.plan} plan · resets ${formatRegionalDate(quota.data.period.end)}` : 'Loading…'}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {quota.isLoading ? (
              <LoadingSkeleton rows={3} cols={1} />
            ) : quota.data ? (
              <>
                <ProgressBar value={quota.data.usage.importsConfirmed} max={quota.data.limits.maxImportsPerMonth} label="Imports this month" />
                <dl className="grid grid-cols-2 gap-2">
                  <dt className="text-muted-foreground">Remaining</dt>
                  <dd className="text-right font-medium">{quota.data.remaining.imports}</dd>
                  <dt className="text-muted-foreground">In progress</dt>
                  <dd className="text-right font-medium">
                    {quota.data.usage.activeImports} / {quota.data.limits.maxConcurrentImports}
                  </dd>
                  <dt className="text-muted-foreground">Rows imported</dt>
                  <dd className="text-right font-medium">{quota.data.usage.rowsCommitted.toLocaleString()}</dd>
                </dl>
                <p className="text-xs text-muted-foreground">Only confirmed imports count. Validation that finds errors does not.</p>
              </>
            ) : (
              <p className="text-destructive">{getApiErrorMessage(quota.error, 'Could not load the allowance')}</p>
            )}
          </CardContent>
        </Card>
      </div>

      <section aria-labelledby="history-heading" className="mt-8 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="history-heading" className="text-base font-semibold">
            Import history
          </h2>
          <div className="flex w-full flex-col gap-2 max-md:grid max-md:grid-cols-2 max-md:[&>select]:min-w-0 sm:w-auto sm:flex-row">
            <label className="sr-only" htmlFor="filter-domain">
              Filter by type
            </label>
            <select id="filter-domain" className={`${selectClass.replace('w-full', 'w-full sm:w-44')}`} value={filterDomain} onChange={(e) => { setFilterDomain(e.target.value as ImportDomain | ''); setCursors([]); }}>
              <option value="">All types</option>
              {Object.entries(DOMAIN_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <label className="sr-only" htmlFor="filter-status">
              Filter by status
            </label>
            <select id="filter-status" className={`${selectClass.replace('w-full', 'w-full sm:w-48')}`} value={filterStatus} onChange={(e) => { setFilterStatus(e.target.value as ImportStatus | ''); setCursors([]); }}>
              <option value="">All statuses</option>
              {Object.entries(STATUS_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </div>
        </div>
        {history.isLoading ? (
          <LoadingSkeleton rows={4} />
        ) : history.error ? (
          <p className="text-sm text-destructive" role="alert">
            {getApiErrorMessage(history.error, 'Could not load imports')}
          </p>
        ) : !history.data?.items.length ? (
          <EmptyState icon={FileSpreadsheet} title="No imports yet" description="Imports you start appear here with their status and results." />
        ) : (
          <>
            <div className="relative overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left">
                  <tr>
                    <th scope="col" className="p-2">File</th>
                    <th scope="col" className="p-2">Type</th>
                    <th scope="col" className="p-2">Status</th>
                    <th scope="col" className="p-2 text-right">Rows</th>
                    <th scope="col" className="p-2">By</th>
                    <th scope="col" className="p-2">Started</th>
                    <th scope="col" className="p-2">Rollback</th>
                    <th scope="col" className="p-2"><span className="sr-only">Open</span></th>
                  </tr>
                </thead>
                <tbody>
                  {history.data.items.map((j) => (
                    <tr key={j.id} className="border-t" {...rowOpenProps(() => navigate(`/imports/${j.id}`))}>
                      <td className="max-w-[220px] truncate p-2 max-md:max-w-none max-md:whitespace-normal max-md:wrap-anywhere" title={j.fileName}>{j.fileName}</td>
                      <td className="p-2">{DOMAIN_LABELS[j.domain]}</td>
                      <td className="p-2"><ImportStatusBadge status={j.status} /></td>
                      <td className="p-2 text-right">{j.counts.committed ? `${j.counts.committed} / ${j.counts.total}` : j.counts.total || '—'}</td>
                      <td className="p-2">{j.createdByName ?? '—'}</td>
                      <td className="p-2">{formatDateTime(j.createdAt)}</td>
                      <td className="p-2">{j.rollback ? <Badge variant="secondary">Rolled back</Badge> : j.rollbackEligible ? <Badge variant="outline">Available</Badge> : '—'}</td>
                      <td className="p-2 text-right">
                        <Button asChild size="sm" variant="ghost">
                          <Link to={`/imports/${j.id}`}>Open</Link>
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" disabled={!cursors.length} onClick={() => setCursors((c) => c.slice(0, -1))}>
                Previous
              </Button>
              <Button variant="outline" size="sm" disabled={!history.data.meta.hasMore} onClick={() => history.data?.meta.nextCursor && setCursors((c) => [...c, history.data!.meta.nextCursor!])}>
                Next
              </Button>
            </div>
          </>
        )}
      </section>
    </AppLayout>
  );
}

export default ImportCenterPage;
