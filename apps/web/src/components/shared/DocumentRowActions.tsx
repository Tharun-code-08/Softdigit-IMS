import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Download, Mail, Pencil } from '@/components/ui/icons';
import { ComposeEmailDialog } from '@/components/shared/ComposeEmailDialog';
import { isRecipientMissing, toastDocumentSent } from '@/lib/document-send-result';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { downloadDocumentPdf, type DocumentPdfKind } from '@/lib/document-pdf';
import { useSendDocumentEmail } from '@/hooks/use-document-send';
import { getApiErrorMessage } from '@/lib/api-error';

type DocumentRowActionsProps = {
  kind: DocumentPdfKind;
  id: string;
  canSend?: boolean;
  resend?: boolean;
};

export function DocumentRowActions({
  kind,
  id,
  canSend = true,
  resend = true,
}: DocumentRowActionsProps) {
  const sendMut = useSendDocumentEmail(kind);
  const navigate = useNavigate();
  const [composeOpen, setComposeOpen] = useState(false);

  const onDownload = async () => {
    try {
      await downloadDocumentPdf(kind, id);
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
    <div className="flex justify-end gap-1">
      <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onDownload} title="Download PDF" aria-label="Download PDF">
        <Download className="h-4 w-4" aria-hidden="true" />
      </Button>
      {canSend && (
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8"
          onClick={onSend}
          disabled={sendMut.isPending}
          title={resend ? 'Resend email' : 'Send email'}
          aria-label={resend ? 'Resend email' : 'Send email'}
        >
          <Mail className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}
      {canSend && (
        <>
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => setComposeOpen(true)} title="Edit and send email" aria-label="Edit and send email">
            <Pencil className="h-4 w-4" aria-hidden="true" />
          </Button>
          {composeOpen ? <ComposeEmailDialog kind={kind} id={id} open={composeOpen} onOpenChange={setComposeOpen} resend={resend} /> : null}
        </>
      )}
    </div>
  );
}
