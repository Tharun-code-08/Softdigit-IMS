import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { DocumentPdfKind } from '@/lib/document-pdf';
import { apiData } from '@/lib/api-data';
import type { SentVia } from '@/lib/document-send-result';

/** Everything that can be emailed from the composer: the documents with a PDF, a credit note and a statement of account. */
export type SendableKind = DocumentPdfKind | 'credit-note' | 'customer-statement' | 'supplier-statement';

/** A statement is for a period; the others have none. */
export type SendPeriod = { from?: string; to?: string };

const SEND_PATH_BY_KIND: Partial<Record<SendableKind, string>> = {
  'credit-note': '/credit-notes',
  'customer-statement': '/accounting/statements',
  'supplier-statement': '/accounting/statements/suppliers',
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

export function canSendDocumentEmail(kind: SendableKind): boolean {
  return Boolean(SEND_PATH_BY_KIND[kind]);
}

/** Asks for the email as it would go out with these changes. Nothing is sent. */
export async function fetchEmailDraft(kind: SendableKind, id: string, compose: ComposeBody = {}, period?: SendPeriod): Promise<EmailDraft> {
  const basePath = SEND_PATH_BY_KIND[kind];
  if (!basePath) throw new Error(`Send not supported for document kind: ${kind}`);
  const res = await api.post(`${basePath}/${id}/send${sendQuery({ draft: 'true', ...period })}`, compose);
  const result = apiData<{ draft?: EmailDraft }>(res);
  if (!result?.draft) throw new Error('The email could not be prepared.');
  return result.draft;
}

/** "?a=1&b=2" from the values that are set. */
function sendQuery(values: Record<string, string | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value) query.set(key, value);
  const text = query.toString();
  return text ? `?${text}` : '';
}

export function useSendDocumentEmail(kind: SendableKind) {
  const qc = useQueryClient();
  const basePath = SEND_PATH_BY_KIND[kind];

  return useMutation({
    mutationFn: async ({ id, resend, compose, period }: { id: string; resend?: boolean; compose?: ComposeBody; period?: SendPeriod }) => {
      if (!basePath) {
        throw new Error(`Send not supported for document kind: ${kind}`);
      }
      const res = await api.post(`${basePath}/${id}/send${sendQuery({ resend: resend ? 'true' : undefined, ...period })}`, compose);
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
      } else if (kind === 'credit-note') {
        qc.invalidateQueries({ queryKey: ['credit-notes'] });
      }
    },
  });
}
