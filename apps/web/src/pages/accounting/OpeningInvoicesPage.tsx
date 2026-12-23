import { FilePicker } from '@/components/shared/file-picker';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import * as XLSX from 'xlsx';
import { PageHeader } from '@/components/shared/page-header';
import { QueryState } from '@/components/shared/query-state';
import { Button } from '@/components/ui/button';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import {
  mapSheetRows,
  templateCsv,
  useImportOpening,
  useOpeningDocuments,
  usePreviewOpening,
  type OpeningDocument,
  type OpeningKind,
  type OpeningPreview,
  type OpeningRow,
} from '@/hooks/accounting/use-opening-invoices';
import { getApiErrorMessage } from '@/lib/api-error';
import { useConfirm } from '@/hooks/use-confirm';
import { cn } from '@/lib/cn';
import { humanizeEnum } from '@/lib/labels';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatDate } from './format-date';

const th = 'px-3 py-2 font-medium';
const WORDS: Record<OpeningKind, { tab: string; plural: string; party: string; file: string }> = {
  INVOICE: { tab: 'Customer invoices', plural: 'invoices', party: 'Customer', file: 'opening-invoices.csv' },
  BILL: { tab: 'Supplier bills', plural: 'bills', party: 'Supplier', file: 'opening-bills.csv' },
};
const FIELD_WORD: Record<string, string> = { party: 'customer or supplier code', number: 'number', date: 'date', amount: 'amount' };

function downloadTemplate(kind: OpeningKind) {
  const url = URL.createObjectURL(new Blob([templateCsv(kind)], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = WORDS[kind].file;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * The first sheet of a CSV or Excel file, as rows keyed by heading, each cell as
 * the text it shows (a CSV is read as written, so 05/04/2026 stays day first;
 * Excel dates in the default format come as YYYY-MM-DD).
 */
async function readSheet(file: File): Promise<Record<string, unknown>[]> {
  // codepage 65001: CSV files are UTF-8 — without it Tamil and other scripts come out as question marks.
  const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array', raw: file.name.toLowerCase().endsWith('.csv'), dateNF: 'yyyy-mm-dd', codepage: 65001 });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  return sheet ? XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '', raw: false, dateNF: 'yyyy-mm-dd' }) : [];
}

function Upload({ kind, canTakeOn }: { kind: OpeningKind; canTakeOn: boolean }) {
  const words = WORDS[kind];
  const previewMutation = usePreviewOpening();
  const importMutation = useImportOpening();
  const { confirm, confirmDialog } = useConfirm();
  const [fileName, setFileName] = useState<string | null>(null);
  const [rows, setRows] = useState<OpeningRow[] | null>(null);
  const [preview, setPreview] = useState<OpeningPreview | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const reset = () => {
    setRows(null);
    setPreview(null);
    setProblem(null);
  };

  const onFile = async (file: File | null) => {
    reset();
    setFileName(file?.name ?? null);
    if (!file) return;
    let read: ReturnType<typeof mapSheetRows>;
    try {
      read = mapSheetRows(await readSheet(file));
    } catch {
      setProblem('The file could not be read: upload a CSV or Excel file.');
      return;
    }
    if (read.missing.length) {
      setProblem(`No column for the ${read.missing.map((f) => FIELD_WORD[f]).join(', ')}. Start from the template.`);
      return;
    }
    if (!read.rows.length) {
      setProblem('The file has no rows below its headings.');
      return;
    }
    setRows(read.rows);
    previewMutation.mutate({ kind, rows: read.rows }, { onSuccess: setPreview, onError: (e) => setProblem(getApiErrorMessage(e, 'The file could not be checked')) });
  };

  const onTakeOn = async () => {
    if (!rows || !preview) return;
    const { ready, total } = preview.summary;
    const ok = await confirm({
      title: `Take on ${ready} ${words.plural} for ${formatAmount(total)}?`,
      description: `Each posts against Temporary Opening on ${formatDate(preview.booksStart)}; a mistake is undone by voiding the document.`,
      confirmLabel: `Take on ${ready} ${words.plural}`,
    });
    if (!ok) return;
    importMutation.mutate(
      { kind, rows },
      {
        onSuccess: (done) => {
          toast.success(`${done.created} opening ${words.plural} taken on (${formatAmount(done.total)})`);
          reset();
          setFileName(null);
        },
        onError: (e) => toast.error(getApiErrorMessage(e, `The ${words.plural} could not be taken on`)),
      },
    );
  };

  const summary = preview?.summary;
  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4" aria-labelledby="upload-heading">
      {confirmDialog}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="upload-heading" className="font-semibold">
            Upload {words.plural}
          </h2>
          <p className="text-sm text-muted-foreground">
            One row per {kind === 'INVOICE' ? 'invoice' : 'bill'} still open in the previous system: the shop (number or name; leave it blank with one shop), the {words.party.toLowerCase()} code, its number, its date (before the books
            start), its due date, and the amount still owed. CSV or Excel.
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => downloadTemplate(kind)}>
          Download a template
        </Button>
      </div>
      <FilePicker label={`${words.tab} file`} accept=".csv,.xlsx,.xls" chosen={fileName} onFiles={(files) => void onFile(files[0] ?? null)} />
      {problem ? (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          {problem}
        </p>
      ) : null}
      {previewMutation.isPending ? <p className="text-sm text-muted-foreground">Checking {fileName}…</p> : null}
      {preview && summary ? (
        <div className="space-y-3" data-testid="opening-preview">
          <p className="text-sm">
            {fileName}: {summary.rows} rows. <strong>{summary.ready} ready</strong> for {formatAmount(summary.total)}
            {summary.withProblems ? (
              <>
                , <strong className="text-destructive">{summary.withProblems} with problems</strong>: correct them in the file and upload it again
              </>
            ) : null}
            . Dated before {formatDate(preview.booksStart)}; posted on it.
          </p>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full min-w-[48rem] text-sm">
              <thead className="border-b border-border text-left text-xs text-muted-foreground">
                <tr>
                  <th className={th}>Row</th>
                  <th className={th}>Shop</th>
                  <th className={th}>{words.party}</th>
                  <th data-mobile-cell="title" className={th}>Number</th>
                  <th className={th}>Date</th>
                  <th className={th}>Due</th>
                  <th data-mobile-cell="amount" className={cn(th, 'text-right')}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.row} className={cn('border-b border-border/60 align-top last:border-0', r.errors.length && 'bg-destructive/5')}>
                    <td className="px-3 py-2 text-muted-foreground">{r.row}</td>
                    <td className="px-3 py-2">{r.shopName ?? '—'}</td>
                    <td className="px-3 py-2">
                      <span className="mr-2 font-mono text-xs text-muted-foreground">{r.partyCode}</span>
                      {r.partyName}
                    </td>
                    <td className="px-3 py-2">
                      {r.number}
                      {r.errors.length ? (
                        <ul className="mt-1 list-disc pl-4 text-xs text-destructive">
                          {r.errors.map((e) => (
                            <li key={e}>{e}</li>
                          ))}
                        </ul>
                      ) : null}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">{r.date ? formatDate(r.date) : '—'}</td>
                    <td className="px-3 py-2 whitespace-nowrap">{r.dueDate ? formatDate(r.dueDate) : '—'}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.amount && !r.errors.length ? formatAmount(r.amount) : (r.amount ?? '—')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview.blocker ? (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" data-testid="opening-blocker">
              {preview.blocker}
            </p>
          ) : null}
          {canTakeOn ? (
            <Button onClick={() => void onTakeOn()} disabled={summary.withProblems > 0 || Boolean(preview.blocker) || importMutation.isPending}>
              Take on {summary.ready} {words.plural}
            </Button>
          ) : (
            <p className="text-sm text-muted-foreground">Taking them on needs the accounting:close permission.</p>
          )}
        </div>
      ) : null}
    </section>
  );
}

function TakenOn({ kind }: { kind: OpeningKind }) {
  const words = WORDS[kind];
  const documentsQuery = useOpeningDocuments(kind);
  return (
    <QueryState query={documentsQuery} what={`opening ${words.plural}`} emptyTitle={`No opening ${words.plural} taken on yet`}>
      {(data) => <TakenOnTable kind={kind} data={data} />}
    </QueryState>
  );
}

function TakenOnTable({ kind, data }: { kind: OpeningKind; data: OpeningDocument[] }) {
  const words = WORDS[kind];
  const open = data.reduce((sum, d) => sum + Number(d.open), 0);
  return (
    <section className="space-y-2" aria-labelledby="taken-heading">
      <h2 id="taken-heading" className="font-semibold">
        Taken on: {data.length} {words.plural}, {formatAmount(open)} still open
      </h2>
      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <table className="w-full min-w-[48rem] text-sm" data-testid="opening-documents">
          <thead className="border-b border-border text-left text-xs text-muted-foreground">
            <tr>
              <th data-mobile-cell="title" className={th}>Number</th>
              <th className={th}>{words.party}</th>
              <th className={th}>Shop</th>
              <th className={th}>Date</th>
              <th className={th}>Due</th>
              <th className={th}>Status</th>
              <th data-mobile-cell="amount" className={cn(th, 'text-right')}>Amount</th>
              <th className={cn(th, 'text-right')}>Open</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.id} className="border-b border-border/60 last:border-0">
                <td className="px-3 py-2">
                  {d.number}
                  {d.reference !== d.number ? <span className="ml-2 text-xs text-muted-foreground">their {d.reference}</span> : null}
                </td>
                <td className="px-3 py-2">{d.partyName}</td>
                <td className="px-3 py-2">{d.shopName}</td>
                <td className="px-3 py-2 whitespace-nowrap">{formatDate(d.date)}</td>
                <td className="px-3 py-2 whitespace-nowrap">{d.dueDate ? formatDate(d.dueDate) : '—'}</td>
                <td className="px-3 py-2">{humanizeEnum(d.status)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatAmount(d.amount)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatAmount(d.open)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/**
 * Opening invoices and bills (accounting roadmap 8.2d): what customers and
 * suppliers owed when the books started, uploaded from the previous system and
 * taken on as real documents, so they age, take payments and are chased.
 */
export function OpeningInvoicesPage() {
  const user = useAuthStore((s) => s.user);
  const canCheck = hasPermission(user, 'accounting:post');
  const canTakeOn = hasPermission(user, 'accounting:close');
  const [kind, setKind] = useState<OpeningKind>('INVOICE');
  return (
    <div className="space-y-6">
      <PageHeader
        title="Opening invoices and bills"
        description="Invoices and bills still open in the previous system when the books started, each taken on with its own number, date and due date against Temporary Opening. They are left out of the GST returns and sales reports."
      >
        <Button variant="outline" asChild>
          <Link to="/accounting/setup">Back to books setup</Link>
        </Button>
      </PageHeader>
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Documents">
        {(Object.keys(WORDS) as OpeningKind[]).map((k) => (
          <Button key={k} size="sm" role="tab" aria-selected={kind === k} variant={kind === k ? 'default' : 'outline'} onClick={() => setKind(k)}>
            {WORDS[k].tab}
          </Button>
        ))}
      </div>
      {canCheck ? <Upload key={kind} kind={kind} canTakeOn={canTakeOn} /> : null}
      <TakenOn kind={kind} />
    </div>
  );
}
