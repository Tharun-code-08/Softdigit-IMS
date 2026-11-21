import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';

/** GSTR-2B reconciliation (accounting roadmap 2, slice 9.1). */

export type Gstr2bStatus = 'MATCHED' | 'MISMATCH' | 'SUGGESTED' | 'MISSING_IN_BOOKS';
export type Gstr2bDocumentType = 'INVOICE' | 'DEBIT_NOTE' | 'CREDIT_NOTE';
export type DifferenceField = 'date' | 'taxable' | 'igst' | 'cgst' | 'sgst' | 'cess' | 'reverseCharge';
export type Difference = { field: DifferenceField; portal: string; books: string };

export type Gstr2bImport = {
  id: string;
  gstin: string;
  /** YYYY-MM. */
  period: string;
  generatedOn: string | null;
  documentCount: number;
  linkedCount: number;
  fileNames: string[];
  uploadedAt: string;
};

export type BookDocument = {
  id: string;
  kind: 'BILL' | 'RETURN';
  number: string;
  supplierNumber: string | null;
  date: string;
  supplierId: string | null;
  supplierName: string;
  supplierGstin: string | null;
  reverseCharge: boolean;
  taxable: string;
  igst: string;
  cgst: string;
  sgst: string;
  cess: string;
};

export type Gstr2bDocument = {
  id: string;
  section: string;
  documentType: Gstr2bDocumentType;
  supplierGstin: string;
  supplierName: string | null;
  number: string;
  originalNumber: string | null;
  date: string;
  placeOfSupply: string | null;
  reverseCharge: boolean;
  itcAvailable: boolean;
  itcReason: string | null;
  supplierFiledOn: string | null;
  supplierPeriod: string | null;
  taxable: string;
  igst: string;
  cgst: string;
  sgst: string;
  cess: string;
  value: string;
  status: Gstr2bStatus;
  accepted: boolean;
  acceptedNote: string | null;
  matchedBy: 'AUTO' | 'MANUAL' | null;
  book: BookDocument | null;
  differences: Difference[];
  note: string | null;
};

export type Itc = { igst: string; cgst: string; sgst: string; cess: string; total: string };

export type Gstr2bReconciliation = {
  import: { id: string; gstin: string; period: string; generatedOn: string | null; fileNames: string[]; documentCount: number; skipped: Record<string, number>; uploadedAt: string };
  window: { from: string; to: string };
  summary: { counts: Record<Gstr2bStatus, number> & { accepted: number; missingIn2b: number }; itcIn2b: Itc; itcMatched: Itc; booksTax: Itc };
  documents: Gstr2bDocument[];
  missingIn2b: (BookDocument & { earlier: boolean })[];
};

export type Gstr2bCandidate = BookDocument & { differences: Difference[] };
export type Gstr2bUploadResult = { id: string; gstin: string; period: string; documents: number; matched: number; keptByHand: number; skipped: Record<string, number>; replaced: boolean };

const unwrap = <T,>(res: { data?: unknown }) => ((res.data as { data?: T })?.data ?? res.data) as T;

function useKeys() {
  const tenant = useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
  return { all: [...accountingKeys.all, 'gstr2b', tenant] as const };
}

export function useGstr2bImports() {
  const { all } = useKeys();
  return useQuery({ queryKey: [...all, 'imports'], queryFn: async () => unwrap<Gstr2bImport[]>(await api.get('/accounting/gstr2b')) });
}

export function useGstr2bReconciliation(id: string | null) {
  const { all } = useKeys();
  return useQuery({
    queryKey: [...all, 'reconciliation', id],
    queryFn: async () => unwrap<Gstr2bReconciliation>(await api.get(`/accounting/gstr2b/${id}`)),
    enabled: Boolean(id),
  });
}

export function useGstr2bCandidates(id: string, documentId: string | null) {
  const { all } = useKeys();
  return useQuery({
    queryKey: [...all, 'candidates', id, documentId],
    queryFn: async () => unwrap<Gstr2bCandidate[]>(await api.get(`/accounting/gstr2b/${id}/candidates`, { params: { documentId } })),
    enabled: Boolean(documentId),
  });
}

function useGstr2bMutation<I, O>(fn: (input: I) => Promise<O>) {
  const queryClient = useQueryClient();
  const { all } = useKeys();
  return useMutation({ mutationFn: fn, onSuccess: () => queryClient.invalidateQueries({ queryKey: all }) });
}

/** Uploads a GSTR-2B (one JSON file, or the several a large one comes in). */
export const useUploadGstr2b = () =>
  useGstr2bMutation(async ({ files, replace }: { files: File[]; replace?: boolean }) => {
    const form = new FormData();
    for (const file of files) form.append('files', file);
    if (replace) form.append('replace', 'true');
    return unwrap<Gstr2bUploadResult>(await api.post('/accounting/gstr2b', form));
  });

export const useRematchGstr2b = () => useGstr2bMutation(async (id: string) => unwrap<{ matched: number; droppedVoided: number }>(await api.post(`/accounting/gstr2b/${id}/rematch`)));
export const useRemoveGstr2b = () => useGstr2bMutation(async (id: string) => unwrap<{ id: string }>(await api.delete(`/accounting/gstr2b/${id}`)));

export const useLinkGstr2b = () =>
  useGstr2bMutation(async ({ id, documentId, book }: { id: string; documentId: string; book: Pick<BookDocument, 'id' | 'kind'> }) =>
    unwrap<{ status: Gstr2bStatus }>(await api.post(`/accounting/gstr2b/${id}/documents/${documentId}/link`, book.kind === 'BILL' ? { supplierBillId: book.id } : { supplierReturnId: book.id })),
  );
export const useUnlinkGstr2b = () => useGstr2bMutation(async ({ id, documentId }: { id: string; documentId: string }) => unwrap<{ id: string }>(await api.post(`/accounting/gstr2b/${id}/documents/${documentId}/unlink`)));
export const useAcceptGstr2b = () =>
  useGstr2bMutation(async ({ id, documentId, note }: { id: string; documentId: string; note: string }) => unwrap<{ id: string }>(await api.post(`/accounting/gstr2b/${id}/documents/${documentId}/accept`, { note })));
export const useUnacceptGstr2b = () => useGstr2bMutation(async ({ id, documentId }: { id: string; documentId: string }) => unwrap<{ id: string }>(await api.post(`/accounting/gstr2b/${id}/documents/${documentId}/unaccept`)));

/** Downloads the reconciliation as CSV. */
export async function downloadGstr2bCsv(id: string) {
  const res = await api.get(`/accounting/gstr2b/${id}/csv`, { responseType: 'blob' });
  const disposition = String(res.headers?.['content-disposition'] ?? '');
  const url = URL.createObjectURL(res.data as Blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'gstr2b-reconciliation.csv';
  a.click();
  URL.revokeObjectURL(url);
}

export const FIELD_LABEL: Record<DifferenceField, string> = { date: 'Date', taxable: 'Taxable value', igst: 'IGST', cgst: 'CGST', sgst: 'SGST', cess: 'Cess', reverseCharge: 'Reverse charge' };
export const SECTION_LABEL: Record<string, string> = { impg: 'imported goods (Bills of Entry)', impgsez: 'goods from SEZ units (Bills of Entry)', isd: 'Input Service Distributor', isda: 'Input Service Distributor (amended)', ecom: 'e-commerce operator', ecoma: 'e-commerce operator (amended)' };

/** A month (YYYY-MM) as "Oct 2026". */
export function monthLabel(period: string): string {
  const [y, m] = period.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export const totalTax = (a: { igst: string; cgst: string; sgst: string; cess: string }) => Number(a.igst) + Number(a.cgst) + Number(a.sgst) + Number(a.cess);
