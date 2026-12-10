import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { DocumentPdfKind } from '@/lib/document-pdf';
import { apiData } from '@/lib/api-data';
import type { SentVia } from '@/lib/document-send-result';

const SEND_PATH_BY_KIND: Partial<Record<DocumentPdfKind, string>> = {
  'purchase-order': '/purchase-orders',
  invoice: '/invoices',
  payment: '/payments',
  'sales-order': '/sales-orders',
  'supplier-bill': '/supplier-bills',
  'supplier-payment': '/supplier-payments',
  'goods-receipt': '/goods-receipts',
  'sales-quotation': '/sales-quotations',
  'goods-return': '/returns/supplier',
};

/** What the person changed in the composer; empty is the one-click send. */
export type ComposeBody = {
  to?: string;
  cc?: string[];
  bcc?: string[];
  subject?: string;
  message?: string;
};

/** The email as it would go out, as the API drafts it. */
export type EmailDraft = {
  to: string;
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  html: string;
  documentNumber: string;
  suggestions: string[];
  sender: { mode: SentVia; label: string; replyTo: string | null };
  warnings: string[];
};

export function canSendDocumentEmail(kind: DocumentPdfKind): boolean {
  return Boolean(SEND_PATH_BY_KIND[kind]);
}

/** Asks for the email as it would go out with these changes. Nothing is sent. */
export async function fetchEmailDraft(kind: DocumentPdfKind, id: string, compose: ComposeBody = {}): Promise<EmailDraft> {
  const basePath = SEND_PATH_BY_KIND[kind];
  if (!basePath) throw new Error(`Send not supported for document kind: ${kind}`);
  const res = await api.post(`${basePath}/${id}/send?draft=true`, compose);
  const result = apiData<{ draft?: EmailDraft }>(res);
  if (!result?.draft) throw new Error('The email could not be prepared.');
  return result.draft;
}

export function useSendDocumentEmail(kind: DocumentPdfKind) {
  const qc = useQueryClient();
  const basePath = SEND_PATH_BY_KIND[kind];

  return useMutation({
    mutationFn: async ({ id, resend, compose }: { id: string; resend?: boolean; compose?: ComposeBody }) => {
      if (!basePath) {
        throw new Error(`Send not supported for document kind: ${kind}`);
      }
      const res = await api.post(`${basePath}/${id}/send${resend ? '?resend=true' : ''}`, compose);
      return apiData(res);
    },
    onSuccess: (_data, { id }) => {
      qc.invalidateQueries({ queryKey: ['document-email-history', kind, id] });
      qc.invalidateQueries({ queryKey: ['email-activity'] });
      if (kind === 'purchase-order') {
        qc.invalidateQueries({ queryKey: ['purchase-orders'] });
      } else if (kind === 'sales-order') {
        qc.invalidateQueries({ queryKey: ['sales-orders'] });
      } else if (kind === 'invoice') {
        qc.invalidateQueries({ queryKey: ['invoices'] });
      } else if (kind === 'payment') {
        qc.invalidateQueries({ queryKey: ['payments'] });
      } else if (kind === 'supplier-bill') {
        qc.invalidateQueries({ queryKey: ['supplier-bills'] });
      } else if (kind === 'supplier-payment') {
        qc.invalidateQueries({ queryKey: ['supplier-payments'] });
      } else if (kind === 'goods-receipt') {
        qc.invalidateQueries({ queryKey: ['goods-receipts'] });
      } else if (kind === 'sales-quotation') {
        qc.invalidateQueries({ queryKey: ['sales-quotations'] });
      } else if (kind === 'goods-return') {
        qc.invalidateQueries({ queryKey: ['returns'] });
      }
    },
  });
}
