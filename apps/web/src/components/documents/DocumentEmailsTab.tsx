import { DocumentEmailHistoryPanel } from '@/components/shared/DocumentEmailHistoryPanel';
import { DocumentWhatsAppPanel } from '@/components/documents/DocumentWhatsAppPanel';
import { isWhatsAppDocumentKind } from '@/hooks/use-document-whatsapp';
import { useDocumentEmailHistory } from '@/hooks/use-document-email-history';
import type { DocumentPdfKind } from '@/lib/document-pdf';

/** Every email (and WhatsApp message, for customer documents) of this document and how it went (apps plan S11a). */
export function DocumentEmailsTab({ kind, id }: { kind: DocumentPdfKind; id: string }) {
  const q = useDocumentEmailHistory(kind, id);
  return (
    <div className="space-y-4">
      {isWhatsAppDocumentKind(kind) ? <DocumentWhatsAppPanel kind={kind} id={id} /> : null}
      <DocumentEmailHistoryPanel summary={q.data?.summary} history={q.data?.history} isLoading={q.isLoading} />
    </div>
  );
}
