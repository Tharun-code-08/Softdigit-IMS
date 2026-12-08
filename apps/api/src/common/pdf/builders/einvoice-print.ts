import * as QRCode from 'qrcode';
import type { EinvoiceDocumentType } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service';
import { formatDocumentDateTime } from '../document-pdf.formatters';
import type { DocumentLayoutEinvoice } from '../templates/document-layout.template';

/** The provider key of the mock GST portal (compliance/gsp), whose IRNs are tests. */
const MOCK_PROVIDER = 'MOCK';

/**
 * What a document prints of its e-invoice: the IRN, acknowledgement number and date, and the portal-signed QR code.
 * Only a live IRN prints; a test IRN from the mock portal says so.
 */
export async function loadEinvoicePrint(prisma: PrismaService, documentType: EinvoiceDocumentType, documentId: string): Promise<DocumentLayoutEinvoice | undefined> {
  const row = await prisma.einvoiceDocument.findUnique({
    where: { documentType_documentId: { documentType, documentId } },
    select: { status: true, provider: true, irn: true, ackNumber: true, ackDate: true, signedQrCode: true },
  });
  if (!row || row.status !== 'GENERATED' || !row.irn || !row.signedQrCode) return undefined;
  return {
    irn: row.irn,
    ackNumber: row.ackNumber ?? '',
    ackDate: row.ackDate ? formatDocumentDateTime(row.ackDate) : '',
    qrDataUrl: await QRCode.toDataURL(row.signedQrCode, { errorCorrectionLevel: 'L', margin: 1, width: 240 }),
    note: row.provider === MOCK_PROVIDER ? 'Test e-invoice from the mock GST portal: not valid for GST.' : undefined,
  };
}
