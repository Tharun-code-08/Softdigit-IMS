import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { isRecipientMissing, toastDocumentSent } from '@/lib/document-send-result';
import { Download, Pencil, Send } from '@/components/ui/icons';
import { PaperSizeToggle } from '@/components/shared/PaperSizeToggle';
import { useInvoicePaperSize, type PaperSize } from '@/hooks/use-invoice-paper';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ComposeEmailDialog } from '@/components/shared/ComposeEmailDialog';
import { DocumentEmailHistoryPanel } from '@/components/shared/DocumentEmailHistoryPanel';
import { downloadDocumentPdf, type DocumentPdfKind } from '@/lib/document-pdf';
import { useSendDocumentEmail } from '@/hooks/use-document-send';
import { useDocumentEmailHistory } from '@/hooks/use-document-email-history';
import { getApiErrorMessage } from '@/lib/api-error';

type DocumentDetailActionsProps = {
  kind: DocumentPdfKind;
  id: string;
  canSend?: boolean;
  resend?: boolean;
  showHistory?: boolean;
};

export function DocumentDetailActions({
  kind,
  id,
  canSend = true,
  resend = true,
  showHistory = true,
}: DocumentDetailActionsProps) {
  const sendMut = useSendDocumentEmail(kind);
  const navigate = useNavigate();
  const emailHistoryQuery = useDocumentEmailHistory(kind, id);
  // Invoices print on the company's paper (Settings › Branding); this download can pick the other size.
  const companyPaper = useInvoicePaperSize();
  const [paperChoice, setPaperChoice] = useState<PaperSize | null>(null);
  const [composeOpen, setComposeOpen] = useState(false);
  const isInvoice = kind === 'invoice';
  const paper = paperChoice ?? companyPaper;

  const onDownload = async () => {
    try {
      await downloadDocumentPdf(kind, id, isInvoice && paperChoice ? { paper: paperChoice } : {});
      toast.success('PDF downloaded');
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, 'Failed to download PDF'));
    }
  };

  const onSend = async () => {
    try {
      const result = await sendMut.mutateAsync({ id, resend });
      toastDocumentSent(result, navigate);
    } catch (err: unknown) {
      // No address on the record: the composer can still send it, to one the person types.
      if (isRecipientMissing(err)) setComposeOpen(true);
      else toast.error(getApiErrorMessage(err, 'Failed to send email'));
    }
  };

  return (
    <div className="space-y-4 max-md:w-full">
      <div className="flex flex-wrap gap-2 max-md:grid max-md:grid-cols-2 max-md:[&>:last-child:nth-child(odd)]:col-span-2">
        {isInvoice ? <PaperSizeToggle value={paper} onChange={setPaperChoice} label="Paper size for this PDF" /> : null}
        <Button variant="outline" size="sm" onClick={onDownload}>
          <Download className="mr-2 h-4 w-4" />
          Download PDF
        </Button>
        {canSend ? (
          <Button variant="outline" size="sm" onClick={onSend} disabled={sendMut.isPending}>
            <Send className="mr-2 h-4 w-4" />
            {sendMut.isPending ? 'Sending…' : resend ? 'Resend email' : 'Send email'}
          </Button>
        ) : null}
        {canSend ? (
          <Button variant="outline" size="sm" onClick={() => setComposeOpen(true)} disabled={sendMut.isPending}>
            <Pencil className="mr-2 h-4 w-4" />
            Edit &amp; send
          </Button>
        ) : null}
      </div>
      {canSend ? <ComposeEmailDialog kind={kind} id={id} open={composeOpen} onOpenChange={setComposeOpen} resend={resend} /> : null}
      {showHistory ? (
        <DocumentEmailHistoryPanel
          summary={emailHistoryQuery.data?.summary}
          history={emailHistoryQuery.data?.history}
          isLoading={emailHistoryQuery.isLoading}
        />
      ) : null}
    </div>
  );
}
