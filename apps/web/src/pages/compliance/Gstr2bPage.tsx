import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { FormErrorBanner } from '@/components/shared/form-error-banner';
import { LoadingSkeleton } from '@/components/shared/loading-skeleton';
import { PageHeader } from '@/components/shared/page-header';
import { QueryErrorLine, QueryState } from '@/components/shared/query-state';
import { Button } from '@/components/ui/button';
import {
  downloadGstr2bCsv,
  FIELD_LABEL,
  monthLabel,
  SECTION_LABEL,
  totalTax,
  useAcceptGstr2b,
  useGstr2bCandidates,
  useGstr2bImports,
  useGstr2bReconciliation,
  useLinkGstr2b,
  useRematchGstr2b,
  useRemoveGstr2b,
  useUnacceptGstr2b,
  useUnlinkGstr2b,
  useUploadGstr2b,
  type Difference,
  type Gstr2bDocument,
  type Gstr2bReconciliation,
  type Gstr2bStatus,
} from '@/hooks/compliance/use-gstr2b';
import { useGstOverview } from '@/hooks/compliance/use-gst';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import { getApiErrorMessage } from '@/lib/api-error';
import { useConfirm } from '@/hooks/use-confirm';
import { cn } from '@/lib/cn';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatDate } from '../accounting/format-date';

const th = 'px-3 py-2 font-medium';
const td = 'px-3 py-2 align-top';

const STATUS: Record<Gstr2bStatus, { label: string; tone: string }> = {
  MATCHED: { label: 'Matched', tone: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200' },
  MISMATCH: { label: 'Mismatch', tone: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200' },
  SUGGESTED: { label: 'Suggested match', tone: 'bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200' },
  MISSING_IN_BOOKS: { label: 'Not in your books', tone: 'bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200' },
};
const TYPE_WORD = { INVOICE: 'Invoice', DEBIT_NOTE: 'Debit note', CREDIT_NOTE: 'Credit note', BILL_OF_ENTRY: 'Bill of entry' } as const;
/** Where a book document opens: a bill's page, or a bill of entry on the bills of entry page (slice 9.4b). */
const bookHref = (book: { id: string; kind: string }) => (book.kind === 'BILL_OF_ENTRY' ? `/compliance/gst/bills-of-entry?record=${book.id}` : book.kind === 'BILL' ? `/supplier-bills/${book.id}` : null);

type Filter = 'attention' | 'all' | Gstr2bStatus | 'MISSING_IN_2B';
/**
 * The GST registers page on GSTR-3B for the whole month and this 2B's GSTIN, whose table 4 comes from this 2B
 * (slice 9.2). Without the GSTIN, a company with several would see GSTR-3B for all of them, from the books.
 */
const gstr3bLink = (period: string, registrationId?: string) => {
  const [y, m] = period.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return `/compliance/gst/registers?tab=gstr3b&from=${period}-01&to=${last}${registrationId ? `&registrationId=${registrationId}` : ''}`;
};
const needsAttention = (d: Gstr2bDocument) => d.status === 'SUGGESTED' || ((d.status === 'MISMATCH' || d.status === 'MISSING_IN_BOOKS') && !d.accepted);

const differenceText = (d: Difference) => (d.field === 'date' ? `${FIELD_LABEL.date}: 2B ${formatDate(d.portal)}, books ${formatDate(d.books)}` : d.field === 'reverseCharge' ? `${FIELD_LABEL.reverseCharge}: 2B ${d.portal}, books ${d.books}` : `${FIELD_LABEL[d.field]}: 2B ${formatAmount(d.portal)}, books ${formatAmount(d.books)}`);

function Upload({ onUploaded }: { onUploaded: (id: string) => void }) {
  const upload = useUploadGstr2b();
  const [files, setFiles] = useState<File[]>([]);
  const [exists, setExists] = useState<string | null>(null);
  // Remounts the file input after an upload, so the picker no longer shows the file sent.
  const [inputKey, setInputKey] = useState(0);

  const send = (replace: boolean) =>
    upload.mutate(
      { files, replace },
      {
        onSuccess: (r) => {
          const skipped = Object.values(r.skipped).reduce((a, b) => a + b, 0);
          toast.success(`${monthLabel(r.period)} for ${r.gstin}: ${r.documents} documents, ${r.matched} matched by number${r.keptByHand ? `, ${r.keptByHand} done by hand kept` : ''}${skipped ? `, ${skipped} not reconciled here` : ''}`);
          setFiles([]);
          setExists(null);
          setInputKey((k) => k + 1);
          onUploaded(r.id);
        },
        onError: (error) => {
          const status = (error as { response?: { status?: number } }).response?.status;
          if (status === 409 && !replace) setExists(getApiErrorMessage(error, 'This month is already uploaded'));
          else toast.error(getApiErrorMessage(error, 'The GSTR-2B could not be uploaded'));
        },
      },
    );

  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-4" aria-labelledby="upload-heading">
      <div>
        <h2 id="upload-heading" className="font-semibold">
          Upload a GSTR-2B
        </h2>
        <p className="text-sm text-muted-foreground">On the GST portal, open Returns, then GSTR-2B for the month, and download it as JSON. A large 2B comes as several files: choose them all.</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <input
          key={inputKey}
          type="file"
          accept=".json,application/json"
          multiple
          aria-label="GSTR-2B JSON files"
          className="text-sm file:mr-3 file:rounded-md file:border file:border-border file:bg-background file:px-3 file:py-1.5 file:text-sm"
          onChange={(e) => {
            setFiles(Array.from(e.target.files ?? []));
            setExists(null);
          }}
        />
        <Button size="sm" disabled={!files.length || upload.isPending} onClick={() => send(false)}>
          {upload.isPending ? 'Uploading…' : 'Upload and match'}
        </Button>
      </div>
      {exists ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          <span>{exists}. Replace it? Links made by hand and acceptances are kept for the same documents.</span>
          <Button size="sm" variant="outline" disabled={upload.isPending} onClick={() => send(true)}>
            Replace it
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function Summary({ data }: { data: Gstr2bReconciliation }) {
  const { counts, itcIn2b, itcMatched, booksTax } = data.summary;
  const accepted = (status: Gstr2bStatus) => {
    const n = data.documents.filter((d) => d.status === status && d.accepted).length;
    return n ? `${n} accepted` : undefined;
  };
  const tiles: { label: string; value: string; hint?: string }[] = [
    { label: 'Matched', value: String(counts.MATCHED) },
    { label: 'Mismatch', value: String(counts.MISMATCH), hint: accepted('MISMATCH') },
    { label: 'Suggested matches', value: String(counts.SUGGESTED) },
    { label: 'Not in your books', value: String(counts.MISSING_IN_BOOKS), hint: accepted('MISSING_IN_BOOKS') },
    { label: 'Bills not in GSTR-2B', value: String(counts.missingIn2b) },
  ];
  const money: { label: string; value: string; hint: string }[] = [
    { label: 'Credit in GSTR-2B', value: itcIn2b.total, hint: 'Where the portal says credit is available, credit notes taken off' },
    { label: 'Credit on matched documents', value: itcMatched.total, hint: 'Matched, or mismatch accepted' },
    { label: `Tax on bills in ${monthLabel(data.import.period)}`, value: booksTax.total, hint: 'As the books have it, returns taken off' },
  ];
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {tiles.map((t) => (
          <div key={t.label} className="rounded-lg border border-border bg-card p-3">
            <dt className="text-xs text-muted-foreground">{t.label}</dt>
            <dd className="text-xl font-semibold tabular-nums">{t.value}</dd>
            {t.hint ? <dd className="text-xs text-muted-foreground">{t.hint}</dd> : null}
          </div>
        ))}
      </dl>
      <dl className="grid gap-3 sm:grid-cols-3">
        {money.map((m) => (
          <div key={m.label} className="rounded-lg border border-border bg-card p-3">
            <dt className="text-xs text-muted-foreground">{m.label}</dt>
            <dd className="text-lg font-semibold tabular-nums">{formatAmount(m.value)}</dd>
            <dd className="text-xs text-muted-foreground">{m.hint}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function LinkPicker({ importId, doc, onDone }: { importId: string; doc: Gstr2bDocument; onDone: () => void }) {
  const candidatesQuery = useGstr2bCandidates(importId, doc.id);
  const { data, isLoading } = candidatesQuery;
  const link = useLinkGstr2b();
  const [choice, setChoice] = useState('');
  const entry = doc.documentType === 'BILL_OF_ENTRY';
  const what = doc.documentType === 'CREDIT_NOTE' ? 'return to the supplier' : entry ? 'bill of entry' : 'bill';
  if (candidatesQuery.isError) return <QueryErrorLine error={candidatesQuery.error} what={`${what}s to link`} onRetry={() => void candidatesQuery.refetch()} />;
  if (isLoading) return <p className="text-sm text-muted-foreground">Looking for {entry ? 'bills of entry' : `${what}s`}…</p>;
  if (!data?.length) {
    return <p className="text-sm text-muted-foreground">No free {what} {entry ? `at port ${doc.portCode}` : `from ${doc.supplierGstin}`}. Record it first, then match again.</p>;
  }
  const picked = data.find((c) => c.id === choice);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label={`Choose the ${what}`} className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={choice} onChange={(e) => setChoice(e.target.value)}>
        <option value="">Choose the {what}…</option>
        {data.map((c) => (
          <option key={c.id} value={c.id}>
            {c.number}
            {c.kind === 'BILL_OF_ENTRY' ? ` · ${c.portCode}` : c.supplierNumber ? ` · ${c.supplierNumber}` : ''} · {formatDate(c.date)} · {formatAmount(Number(c.taxable) + totalTax(c))}
            {c.differences.length ? ` · ${c.differences.length} difference${c.differences.length === 1 ? '' : 's'}` : ' · same figures'}
          </option>
        ))}
      </select>
      <Button
        size="sm"
        disabled={!picked || link.isPending}
        onClick={() =>
          picked &&
          link.mutate(
            { id: importId, documentId: doc.id, book: picked },
            { onSuccess: (r) => (toast.success(r.status === 'MATCHED' ? `Matched to ${picked.number}` : `Linked to ${picked.number}, with differences`), onDone()), onError: (e) => toast.error(getApiErrorMessage(e, 'It could not be linked')) },
          )
        }
      >
        Link
      </Button>
      <Button size="sm" variant="ghost" onClick={onDone}>
        Cancel
      </Button>
    </div>
  );
}

function AcceptForm({ importId, doc, onDone }: { importId: string; doc: Gstr2bDocument; onDone: () => void }) {
  const accept = useAcceptGstr2b();
  const [note, setNote] = useState('');
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        accept.mutate({ id: importId, documentId: doc.id, note }, { onSuccess: () => (toast.success('Accepted'), onDone()), onError: (err) => toast.error(getApiErrorMessage(err, 'It could not be accepted')) });
      }}
    >
      <input
        aria-label="Why it is accepted"
        className="h-9 min-w-[16rem] flex-1 rounded-md border border-input bg-background px-2 text-sm"
        placeholder={doc.status === 'MISMATCH' ? 'Why, e.g. supplier rounded the tax' : 'Why, e.g. not our purchase, supplier asked to amend'}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <Button size="sm" type="submit" disabled={note.trim().length < 5 || accept.isPending}>
        Accept
      </Button>
      <Button size="sm" variant="ghost" type="button" onClick={onDone}>
        Cancel
      </Button>
    </form>
  );
}

function DocumentRow({ importId, doc, canAct }: { importId: string; doc: Gstr2bDocument; canAct: boolean }) {
  const [open, setOpen] = useState<'link' | 'accept' | null>(null);
  const link = useLinkGstr2b();
  const unlink = useUnlinkGstr2b();
  const unaccept = useUnacceptGstr2b();
  const status = STATUS[doc.status];
  const linked = doc.status === 'MATCHED' || doc.status === 'MISMATCH';
  const fail = (what: string) => (e: unknown) => toast.error(getApiErrorMessage(e, what));
  return (
    <>
      <tr className="border-b border-border/60 last:border-0" data-testid={`gstr2b-row-${doc.number}`}>
        <td className={td}>
          <div>{doc.supplierName ?? (doc.documentType === 'BILL_OF_ENTRY' ? 'Customs' : '—')}</div>
          <div className="font-mono text-xs text-muted-foreground">{doc.supplierGstin}</div>
        </td>
        <td className={td}>
          <div>{doc.number}</div>
          <div className="text-xs text-muted-foreground">
            {TYPE_WORD[doc.documentType]}
            {doc.portCode ? ` · ${doc.portCode}` : ''}
            {doc.amended ? ', amended' : ''}
            {doc.originalNumber ? `, amends ${doc.originalNumber}` : ''}
            {doc.reverseCharge ? ', reverse charge' : ''}
          </div>
        </td>
        <td className={cn(td, 'whitespace-nowrap')}>{formatDate(doc.date)}</td>
        <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(doc.taxable)}</td>
        <td className={cn(td, 'text-right tabular-nums')}>
          {formatAmount(totalTax(doc))}
          {!doc.itcAvailable ? <div className="text-xs text-destructive">No credit{doc.itcReason ? ` (${doc.itcReason})` : ''}</div> : null}
        </td>
        <td className={td}>
          <span className={cn('inline-block rounded px-2 py-0.5 text-xs font-medium', status.tone)}>{status.label}</span>
          {doc.accepted ? <span className="ml-1 inline-block rounded bg-muted px-2 py-0.5 text-xs">Accepted</span> : null}
          {doc.matchedBy === 'MANUAL' ? <div className="text-xs text-muted-foreground">linked by hand</div> : null}
        </td>
        <td className={td}>
          {doc.book ? (
            bookHref(doc.book) ? (
              <Link to={bookHref(doc.book)!} className="text-primary underline-offset-4 hover:underline">
                {doc.book.kind === 'BILL_OF_ENTRY' ? `Bill of entry ${doc.book.number}` : doc.book.number}
              </Link>
            ) : (
              doc.book.number
            )
          ) : (
            '—'
          )}
          {doc.book?.supplierNumber && doc.book.kind !== 'BILL_OF_ENTRY' ? <div className="text-xs text-muted-foreground">their {doc.book.supplierNumber}</div> : null}
        </td>
        <td className={cn(td, 'text-xs')}>
          {doc.differences.length ? (
            <ul className="space-y-0.5">
              {doc.differences.map((d) => (
                <li key={d.field}>{differenceText(d)}</li>
              ))}
            </ul>
          ) : null}
          {doc.note ? <p className="text-muted-foreground">{doc.note}</p> : null}
          {doc.accepted && doc.acceptedNote ? <p className="text-muted-foreground">Accepted: {doc.acceptedNote}</p> : null}
        </td>
        <td className={cn(td, 'whitespace-nowrap text-right')}>
          {canAct ? (
            <div className="flex flex-wrap justify-end gap-1">
              {doc.status === 'SUGGESTED' && doc.book ? (
                <Button size="sm" disabled={link.isPending} onClick={() => link.mutate({ id: importId, documentId: doc.id, book: doc.book! }, { onSuccess: () => toast.success(`Matched to ${doc.book!.number}`), onError: fail('It could not be linked') })}>
                  Confirm
                </Button>
              ) : null}
              {!linked ? (
                <Button size="sm" variant="outline" onClick={() => setOpen(open === 'link' ? null : 'link')}>
                  {doc.status === 'SUGGESTED' ? 'Other…' : 'Link…'}
                </Button>
              ) : (
                <Button size="sm" variant="outline" disabled={unlink.isPending} onClick={() => unlink.mutate({ id: importId, documentId: doc.id }, { onSuccess: () => toast.success('Unlinked'), onError: fail('It could not be unlinked') })}>
                  Unlink
                </Button>
              )}
              {(doc.status === 'MISMATCH' || doc.status === 'MISSING_IN_BOOKS') && !doc.accepted ? (
                <Button size="sm" variant="outline" onClick={() => setOpen(open === 'accept' ? null : 'accept')}>
                  Accept…
                </Button>
              ) : null}
              {doc.accepted ? (
                <Button size="sm" variant="ghost" disabled={unaccept.isPending} onClick={() => unaccept.mutate({ id: importId, documentId: doc.id }, { onSuccess: () => toast.success('Acceptance withdrawn'), onError: fail('It could not be changed') })}>
                  Undo accept
                </Button>
              ) : null}
            </div>
          ) : null}
        </td>
      </tr>
      {open ? (
        <tr className="border-b border-border/60 bg-muted/40">
          <td colSpan={9} className="px-3 py-2">
            {open === 'link' ? <LinkPicker importId={importId} doc={doc} onDone={() => setOpen(null)} /> : <AcceptForm importId={importId} doc={doc} onDone={() => setOpen(null)} />}
          </td>
        </tr>
      ) : null}
    </>
  );
}

function Reconciliation({ id, canAct, onRemoved }: { id: string; canAct: boolean; onRemoved: () => void }) {
  const reconciliationQuery = useGstr2bReconciliation(id);
  const { data, isLoading, error } = reconciliationQuery;
  const { confirm, confirmDialog } = useConfirm();
  const { data: gst } = useGstOverview();
  const rematch = useRematchGstr2b();
  const remove = useRemoveGstr2b();
  const [filter, setFilter] = useState<Filter>('attention');

  const rows = useMemo(() => {
    if (!data) return [];
    if (filter === 'all') return data.documents;
    if (filter === 'attention') return data.documents.filter(needsAttention);
    if (filter === 'MISSING_IN_2B') return [];
    return data.documents.filter((d) => d.status === filter);
  }, [data, filter]);

  if (isLoading) return <LoadingSkeleton rows={5} cols={5} />;
  if (error || !data)
    return <FormErrorBanner message={getApiErrorMessage(error, 'The reconciliation could not be loaded.')} onRetry={() => void reconciliationQuery.refetch()} />;

  const skipped = Object.entries(data.import.skipped).filter(([, n]) => n > 0);
  // A 2B uploaded before its import sections were read (slice 9.4b) says so; uploading it again reads them.
  const importsSkipped = skipped.some(([section]) => section === 'impg' || section === 'impgsez');
  const attention = data.documents.filter(needsAttention).length;
  const filters: { key: Filter; label: string }[] = [
    { key: 'attention', label: `Needs attention (${attention})` },
    { key: 'all', label: `All (${data.documents.length})` },
    { key: 'MATCHED', label: `Matched (${data.summary.counts.MATCHED})` },
    { key: 'MISMATCH', label: `Mismatch (${data.summary.counts.MISMATCH})` },
    { key: 'SUGGESTED', label: `Suggested (${data.summary.counts.SUGGESTED})` },
    { key: 'MISSING_IN_BOOKS', label: `Not in your books (${data.summary.counts.MISSING_IN_BOOKS})` },
    { key: 'MISSING_IN_2B', label: `Bills not in GSTR-2B (${data.missingIn2b.length})` },
  ];

  return (
    <section className="space-y-4" aria-labelledby="reconciliation-heading">
      {confirmDialog}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="reconciliation-heading" className="text-lg font-semibold">
            {monthLabel(data.import.period)} · {data.import.gstin}
          </h2>
          <p className="text-sm text-muted-foreground">
            {data.import.documentCount} documents{data.import.generatedOn ? `, generated on the portal ${formatDate(data.import.generatedOn)}` : ''}. Bills from {formatDate(data.window.from)} to {formatDate(data.window.to)} are matched against it.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canAct ? (
            <Button size="sm" variant="outline" disabled={rematch.isPending} onClick={() => rematch.mutate(id, { onSuccess: (r) => toast.success(`${r.matched} more matched by number${r.droppedVoided ? `; ${r.droppedVoided} links to voided bills dropped` : ''}`), onError: (e) => toast.error(getApiErrorMessage(e, 'Matching failed')) })}>
              Match again
            </Button>
          ) : null}
          <Button size="sm" variant="outline" onClick={() => downloadGstr2bCsv(id).catch((e) => toast.error(getApiErrorMessage(e, 'The CSV could not be downloaded')))}>
            Download CSV
          </Button>
          <Button size="sm" variant="outline" asChild>
            <Link to={gstr3bLink(data.import.period, gst?.registrations?.find((r) => r.gstin.toUpperCase() === data.import.gstin.toUpperCase())?.id)}>GSTR-3B for {monthLabel(data.import.period)}</Link>
          </Button>
          {canAct ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={remove.isPending}
              onClick={async () => {
                const ok = await confirm({
                  title: `Remove the GSTR-2B for ${monthLabel(data.import.period)}?`,
                  description: 'Its links go with it; the bills stay.',
                  confirmLabel: 'Remove GSTR-2B',
                  variant: 'destructive',
                });
                if (!ok) return;
                remove.mutate(id, { onSuccess: () => (toast.success('Removed'), onRemoved()), onError: (e) => toast.error(getApiErrorMessage(e, 'It could not be removed')) });
              }}
            >
              Remove
            </Button>
          ) : null}
        </div>
      </div>
      <Summary data={data} />
      {skipped.length ? (
        <p className="rounded-md border border-border bg-muted/40 p-3 text-sm">
          Not reconciled here yet: {skipped.map(([section, n]) => `${n} ${SECTION_LABEL[section] ?? section} document${n === 1 ? '' : 's'}`).join(', ')}.
          {importsSkipped ? ' Upload this GSTR-2B again to match its bills of entry; until then GSTR-3B takes import credit from the books.' : ''}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Show">
        {filters.map((f) => (
          <Button key={f.key} size="sm" role="tab" aria-selected={filter === f.key} variant={filter === f.key ? 'default' : 'outline'} onClick={() => setFilter(f.key)}>
            {f.label}
          </Button>
        ))}
      </div>
      {filter === 'MISSING_IN_2B' ? (
        data.missingIn2b.length ? (
          <div key="missing" className="rounded-lg border border-border bg-card">
            <div className="relative overflow-x-auto">
              <table className="w-full min-w-[48rem] text-sm" data-testid="gstr2b-missing">
                <thead className="border-b border-border text-left text-xs text-muted-foreground">
                  <tr>
                    <th className={th}>Bill</th>
                    <th className={th}>Supplier</th>
                    <th className={th}>Their number</th>
                    <th className={th}>Date</th>
                    <th className={cn(th, 'text-right')}>Taxable value</th>
                    <th className={cn(th, 'text-right')}>Tax</th>
                  </tr>
                </thead>
                <tbody>
                  {data.missingIn2b.map((b) => (
                    <tr key={b.id} className="border-b border-border/60 last:border-0">
                      <td className={td}>
                        <Link to={bookHref(b)!} className="text-primary underline-offset-4 hover:underline">
                          {b.kind === 'BILL_OF_ENTRY' ? `Bill of entry ${b.number}` : b.number}
                        </Link>
                        {b.earlier ? <div className="text-xs text-muted-foreground">from an earlier month</div> : null}
                      </td>
                      <td className={td}>
                        <div>{b.supplierName}</div>
                        <div className="font-mono text-xs text-muted-foreground">{b.kind === 'BILL_OF_ENTRY' ? `port ${b.portCode}` : b.supplierGstin}</div>
                      </td>
                      <td className={td}>{b.kind === 'BILL_OF_ENTRY' ? '—' : (b.supplierNumber ?? '—')}</td>
                      <td className={cn(td, 'whitespace-nowrap')}>{formatDate(b.date)}</td>
                      <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(b.taxable)}</td>
                      <td className={cn(td, 'text-right tabular-nums')}>{formatAmount(totalTax(b))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="border-t border-border p-3 text-xs text-muted-foreground">
              Credit on these may not be taken until the supplier reports them in their GSTR-1 and they reach your GSTR-2B; bills of entry reach it from customs (ICEGATE).
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Every bill with GST up to the end of the month is in a GSTR-2B.</p>
        )
      ) : rows.length ? (
        <div key="documents" className="relative overflow-x-auto rounded-lg border border-border bg-card">
          <table className="w-full min-w-[64rem] text-sm" data-testid="gstr2b-documents">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className={th}>Supplier</th>
                <th className={th}>Number</th>
                <th className={th}>Date</th>
                <th className={cn(th, 'text-right')}>Taxable value</th>
                <th className={cn(th, 'text-right')}>Tax</th>
                <th className={th}>Status</th>
                <th className={th}>Bill</th>
                <th className={th}>Differences</th>
                <th className={th}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((doc) => (
                <DocumentRow key={doc.id} importId={id} doc={doc} canAct={canAct} />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{filter === 'attention' ? 'Nothing needs attention: every document is matched or accepted.' : 'None.'}</p>
      )}
    </section>
  );
}

/**
 * GSTR-2B reconciliation (accounting roadmap 2, slice 9.1): the month's GSTR-2B from the GST portal matched to the
 * bills, so credit is only taken on supplier invoices the portal shows.
 */
export function Gstr2bPage() {
  const user = useAuthStore((s) => s.user);
  const canAct = hasPermission(user, 'compliance:write');
  const importsQuery = useGstr2bImports();
  const { data: imports } = importsQuery;
  const [params, setParams] = useSearchParams();
  const selected = params.get('id') ?? imports?.[0]?.id ?? null;
  const select = (id: string | null) => setParams(id ? { id } : {}, { replace: true });

  return (
    <div className="space-y-6">
      <PageHeader title="GSTR-2B reconciliation" description="Match the supplier invoices and notes in your GSTR-2B to your bills, and its bills of entry to yours. Input tax credit may only be taken on documents that appear in GSTR-2B.">
        <Button variant="outline" asChild>
          <Link to="/compliance/gst/registers">GST registers and returns</Link>
        </Button>
      </PageHeader>
      {canAct ? <Upload onUploaded={select} /> : null}
      <QueryState query={importsQuery} what="GSTR-2B uploads" emptyTitle="No GSTR-2B uploaded yet">
        {(imports) => (
        <>
          <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="GSTR-2B uploaded">
            {imports.map((i) => (
              <Button key={i.id} size="sm" role="tab" aria-selected={selected === i.id} variant={selected === i.id ? 'default' : 'outline'} onClick={() => select(i.id)}>
                {monthLabel(i.period)}
                {new Set(imports.map((x) => x.gstin)).size > 1 ? ` · ${i.gstin}` : ''}
                <span className="ml-2 text-xs opacity-80">
                  {i.linkedCount}/{i.documentCount}
                </span>
              </Button>
            ))}
          </div>
          {selected ? <Reconciliation key={selected} id={selected} canAct={canAct} onRemoved={() => select(null)} /> : null}
        </>
        )}
      </QueryState>
    </div>
  );
}

export default Gstr2bPage;
