import { useState } from 'react';
import { Alert } from 'react-native';
import * as Print from 'expo-print';
import { confirmAction } from '@/components/ConfirmSheet';
import { Button } from '@/components/ui';
import { getApiErrorMessage } from '@/lib/api-error';
import { invoicePdfUrl } from '@/lib/invoice-chase';
import { downloadAndSharePdf, downloadPdfFile } from '@/lib/pdf-download';

/**
 * The 80 mm till receipt, printed through Android's printing (any printer the phone knows). The server makes it; where
 * it cannot (a bill in another currency has no receipt) the bill's own PDF is offered instead.
 */
export function PrintReceiptButton({
  invoiceId,
  invoiceNumber,
  before,
  variant = 'secondary',
}: {
  invoiceId: string;
  invoiceNumber: string;
  /** Asked before printing; false stops it. */
  before?: () => Promise<boolean>;
  variant?: 'primary' | 'secondary';
}) {
  const [busy, setBusy] = useState(false);

  async function offerInvoicePdf(why: string) {
    const url = invoicePdfUrl(invoiceId);
    if (!url) return;
    const yes = await confirmAction({ title: 'No till receipt', message: `${why} Share the invoice PDF instead?`, confirmLabel: 'Share the PDF', icon: 'document-outline' });
    if (!yes) return;
    try {
      await downloadAndSharePdf(url, `${invoiceNumber}.pdf`);
    } catch (err) {
      Alert.alert('PDF not downloaded', getApiErrorMessage(err, 'Could not download the PDF.'));
    }
  }

  async function print() {
    if (before && !(await before())) return;
    setBusy(true);
    try {
      let uri: string;
      try {
        uri = await downloadPdfFile(`/documents/pos-bill/${invoiceId}/pdf`, `receipt-${invoiceNumber}.pdf`);
      } catch (err) {
        await offerInvoicePdf(getApiErrorMessage(err, 'Could not get the receipt.'));
        return;
      }
      try {
        await Print.printAsync({ uri });
      } catch {
        // Closing the print screen ends here too, so this does not say that anything failed.
      }
    } finally {
      setBusy(false);
    }
  }

  return <Button label="Print receipt" icon="print-outline" variant={variant} loading={busy} disabled={busy} onPress={() => void print()} />;
}
