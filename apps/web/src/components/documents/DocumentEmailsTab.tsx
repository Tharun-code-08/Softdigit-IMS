import { DocumentEmailHistoryPanel } from '@/components/shared/DocumentEmailHistoryPanel';
import { useDocumentEmailHistory } from '@/hooks/use-document-email-history';
import type { DocumentPdfKind } from '@/lib/document-pdf';

/** Every email of this document and how it went (apps plan S11a). */
export function DocumentEmailsTab({ kind, id }: { kind: DocumentPdfKind; id: string }) {
  const q = useDocumentEmailHistory(kind, id);
  return <DocumentEmailHistoryPanel summary={q.data?.summary} history={q.data?.history} isLoading={q.isLoading} />;
}
