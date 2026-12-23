import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import { apiData } from '@/lib/api-data';
import { patchIn, removeIn, useOptimisticMutation, type OptimisticPatch } from '@/lib/optimistic';

export type ChequePoint = { x: number; y: number };
/** Where each field goes, in millimetres from the cheque leaf's top-left corner. */
export type ChequeLayout = {
  date: ChequePoint & { spacing: number };
  payee: ChequePoint & { width: number };
  amountWords: ChequePoint & { width: number; lineHeight: number };
  amountFigures: ChequePoint;
  accountNumber: ChequePoint;
  signatory: ChequePoint;
  acPayee: ChequePoint;
};

/** A CTS-2010 leaf (202 × 92 mm), as the server lays it out by default. */
export const CTS_2010_LAYOUT: ChequeLayout = {
  date: { x: 152, y: 8, spacing: 5.1 },
  payee: { x: 18, y: 19.5, width: 150 },
  amountWords: { x: 30, y: 27.5, width: 132, lineHeight: 7.5 },
  amountFigures: { x: 160, y: 36 },
  accountNumber: { x: 22, y: 48 },
  signatory: { x: 140, y: 62 },
  acPayee: { x: 8, y: 7 },
};

export const CHEQUE_FIELDS: { key: keyof ChequeLayout; label: string; extra?: { key: 'spacing' | 'width' | 'lineHeight'; label: string }[] }[] = [
  { key: 'date', label: 'Date', extra: [{ key: 'spacing', label: 'Box spacing' }] },
  { key: 'payee', label: 'Payee', extra: [{ key: 'width', label: 'Width' }] },
  {
    key: 'amountWords',
    label: 'Amount in words',
    extra: [
      { key: 'width', label: 'Width' },
      { key: 'lineHeight', label: 'Line height' },
    ],
  },
  { key: 'amountFigures', label: 'Amount in figures' },
  { key: 'accountNumber', label: 'Account number' },
  { key: 'signatory', label: 'Signatory' },
  { key: 'acPayee', label: 'A/C payee crossing' },
];

export type ChequeTemplate = {
  id: string;
  name: string;
  bankAccountId: string | null;
  bankAccount: { id: string; bankName: string; accountNumber: string } | null;
  paper: 'CHEQUE' | 'A4';
  widthMm: number;
  heightMm: number;
  offsetXMm: number;
  offsetYMm: number;
  fontSizePt: number;
  dateStyle: 'BOXES' | 'TEXT';
  acPayee: boolean;
  printAccountNumber: boolean;
  signatoryText: string | null;
  layout: ChequeLayout;
  createdAt: string;
  updatedAt: string;
};

export type ChequeTemplateInput = Omit<ChequeTemplate, 'id' | 'bankAccount' | 'createdAt' | 'updatedAt'>;

export type PrintChequeInput = { source?: { type: 'SUPPLIER_PAYMENT' | 'PAYMENT_ENTRY'; id: string }; payee?: string; amount?: number; date?: string };

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);
const BASE = '/accounting/cheque-templates';

function useTenant() {
  return useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
}

export function useChequeTemplates() {
  const tenant = useTenant();
  return useQuery({ queryKey: [...accountingKeys.all, 'cheque-templates', tenant], queryFn: async () => unwrap<ChequeTemplate[]>(await api.get(BASE)) });
}

function useChequeMutation<I, O>(fn: (input: I) => Promise<O>, optimistic?: (input: I) => OptimisticPatch[]) {
  const qc = useQueryClient();
  return useOptimisticMutation({ mutationFn: fn, optimistic, onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }) });
}

export const useCreateChequeTemplate = () => useChequeMutation(async (input: ChequeTemplateInput) => unwrap<ChequeTemplate>(await api.post(BASE, input)));
export const useUpdateChequeTemplate = () => useChequeMutation(async ({ id, ...input }: { id: string } & Partial<ChequeTemplateInput>) => unwrap<ChequeTemplate>(await api.patch(`${BASE}/${id}`, input)), ({ id, ...input }) => patchIn(accountingKeys.all, id, input));
export const useDeleteChequeTemplate = () => useChequeMutation(async ({ id }: { id: string }) => unwrap<{ deleted: boolean }>(await api.delete(`${BASE}/${id}`)), ({ id }) => removeIn(accountingKeys.all, id));

/**
 * Prints a cheque: the server renders the PDF, which is saved as a download. A refusal comes back as a blob too, so
 * its message is read out of it.
 */
export async function printCheque(templateId: string, input: PrintChequeInput): Promise<void> {
  try {
    const res = await api.post(`${BASE}/${templateId}/print`, input, { responseType: 'blob' });
    const disposition = String(res.headers?.['content-disposition'] ?? '');
    const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'cheque.pdf';
    const url = URL.createObjectURL(res.data as Blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  } catch (error) {
    const data = (error as { response?: { data?: unknown } })?.response?.data;
    if (data instanceof Blob) {
      const text = await data.text().catch(() => '');
      let message = '';
      try {
        message = (JSON.parse(text) as { error?: { message?: string }; message?: string })?.error?.message ?? '';
      } catch {
        message = '';
      }
      throw new Error(message || 'Could not print the cheque', { cause: error });
    }
    throw error;
  }
}
