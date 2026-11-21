import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import { apiData } from '@/lib/api-data';

export type OpeningKind = 'INVOICE' | 'BILL';

/** A row of an upload, as read from the file. */
export type OpeningRow = { shop?: string; party: string; number: string; date: string; dueDate?: string; amount: string; remarks?: string };

export type CheckedRow = {
  row: number;
  shopId: string | null;
  shopName: string | null;
  partyId: string | null;
  partyName: string | null;
  partyCode: string;
  number: string;
  date: string | null;
  dueDate: string | null;
  amount: string | null;
  remarks: string | null;
  errors: string[];
};

export type OpeningPreview = {
  kind: OpeningKind;
  booksStart: string;
  /** Why nothing can be posted on the books start (its period closed or locked), if so. */
  blocker: string | null;
  summary: { rows: number; ready: number; withProblems: number; total: string };
  rows: CheckedRow[];
};

export type OpeningDocument = {
  id: string;
  number: string;
  /** The number in the previous system (a bill's own number comes from the bill series). */
  reference: string;
  date: string;
  dueDate: string | null;
  status: string;
  shopName: string;
  partyCode: string;
  partyName: string;
  amount: string;
  open: string;
  takenOn: string;
};

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);

export function useOpeningDocuments(kind: OpeningKind) {
  const tenant = useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
  return useQuery({
    queryKey: [...accountingKeys.all, 'opening-invoices', tenant, kind],
    queryFn: async () => unwrap<OpeningDocument[]>(await api.get('/accounting/opening-invoices', { params: { kind } })),
  });
}

export function usePreviewOpening() {
  return useMutation({
    mutationFn: async (input: { kind: OpeningKind; rows: OpeningRow[] }) => unwrap<OpeningPreview>(await api.post('/accounting/opening-invoices/preview', input)),
  });
}

export function useImportOpening() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { kind: OpeningKind; rows: OpeningRow[] }) =>
      unwrap<{ created: number; total: string; booksStart: string }>(await api.post('/accounting/opening-invoices', input)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: accountingKeys.all }),
  });
}

/** Column headings accepted for each field (any case, spaces and punctuation ignored). */
const HEADINGS: Record<keyof OpeningRow, string[]> = {
  shop: ['shop', 'shopnumber', 'shopno', 'shopcode', 'branch', 'plant'],
  party: ['party', 'partycode', 'customer', 'customercode', 'supplier', 'suppliercode', 'code'],
  number: ['number', 'invoicenumber', 'invoiceno', 'billnumber', 'billno', 'documentnumber', 'docno', 'reference', 'invoice'],
  date: ['date', 'invoicedate', 'billdate', 'documentdate'],
  dueDate: ['duedate', 'due', 'dueon'],
  amount: ['amount', 'outstanding', 'balance', 'open', 'openamount', 'amountdue', 'pending'],
  remarks: ['remarks', 'notes', 'narration', 'description'],
};

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** A spreadsheet date cell (a JS Date from SheetJS) as YYYY-MM-DD; other cells as trimmed text. */
function cellText(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return value === null || value === undefined ? '' : String(value).trim();
}

/**
 * Rows of a sheet (as objects keyed by heading) mapped to upload rows. Returns
 * the fields it could not find a column for, so the page can say so.
 */
export function mapSheetRows(sheet: Record<string, unknown>[]): { rows: OpeningRow[]; missing: (keyof OpeningRow)[] } {
  const headings = sheet.length ? Object.keys(sheet[0]) : [];
  const column = {} as Record<keyof OpeningRow, string | undefined>;
  for (const field of Object.keys(HEADINGS) as (keyof OpeningRow)[]) {
    column[field] = headings.find((h) => HEADINGS[field].includes(squash(h)));
  }
  const missing = (['party', 'number', 'date', 'amount'] as const).filter((f) => !column[f]);
  const rows = sheet
    .map((r) => {
      const get = (f: keyof OpeningRow) => (column[f] ? cellText(r[column[f]!]) : '');
      const row: OpeningRow = { party: get('party'), number: get('number'), date: get('date'), amount: get('amount') };
      if (get('shop')) row.shop = get('shop');
      if (get('dueDate')) row.dueDate = get('dueDate');
      if (get('remarks')) row.remarks = get('remarks');
      return row;
    })
    .filter((r) => r.party || r.number || r.date || r.amount);
  return { rows, missing };
}

/** A starting file: the headings and one example row. */
export function templateCsv(kind: OpeningKind): string {
  const party = kind === 'INVOICE' ? 'Customer code' : 'Supplier code';
  return [`Shop,${party},Number,Date,Due date,Amount,Remarks`, `,${kind === 'INVOICE' ? 'C-0001' : 'S-0001'},OLD/0001,2026-03-15,2026-04-14,12500.00,`].join('\r\n') + '\r\n';
}
