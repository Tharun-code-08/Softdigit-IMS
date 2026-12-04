import { emailButton, emailDetails, emailGreeting, emailItemsTable, emailLinkFallback, emailMultiline, emailParagraph } from './design/components';
import { emailTextFooter, renderEmailLayout } from './design/layout';

export type ReturnNoticeLine = {
  code: string;
  description: string;
  grnQuantity: string;
  returnQuantity: string;
  reason: string;
  imageCount: number;
};

export type ReturnNoticeEmailContent = {
  supplierName: string;
  returnNumber: string;
  returnDate: string;
  grNumber: string;
  shopName: string;
  companyName: string;
  supplierRef?: string | null;
  remarks?: string | null;
  acknowledgementUrl: string;
  lines: ReturnNoticeLine[];
};

export function returnNoticeSubject(content: ReturnNoticeEmailContent): string {
  return `Return notice ${content.returnNumber} from ${content.companyName}`;
}

export function returnNoticeText(content: ReturnNoticeEmailContent): string {
  const lines = [
    `Hello ${content.supplierName},`,
    '',
    `Please review return notice ${content.returnNumber} raised against goods receipt ${content.grNumber}.`,
    `Plant: ${content.shopName}`,
    `Date: ${content.returnDate}`,
    content.supplierRef ? `Supplier reference: ${content.supplierRef}` : null,
    '',
    'Returned items:',
    ...content.lines.map(
      (line) =>
        `- ${line.code} ${line.description ? `(${line.description}) ` : ''}| Received: ${line.grnQuantity} | Returned: ${line.returnQuantity} | Reason: ${line.reason} | Photos: ${line.imageCount}`,
    ),
    '',
    `Acknowledge the return notice: ${content.acknowledgementUrl}`,
    content.remarks ? '' : null,
    content.remarks ? `Notes: ${content.remarks}` : null,
    '',
    'Thank you,',
    content.companyName,
    emailTextFooter({ kind: 'workspace', workspaceName: content.companyName }),
  ].filter((line) => line !== null);

  return lines.join('\n');
}

export function returnNoticeHtml(content: ReturnNoticeEmailContent): string {
  return renderEmailLayout({
    kind: 'workspace',
    workspaceName: content.companyName,
    title: `Return notice ${content.returnNumber}`,
    preheader: `Goods returned against ${content.grNumber}. Please acknowledge.`,
    bodyHtml: [
      emailGreeting(content.supplierName),
      emailParagraph(`Please review this return notice raised against goods receipt ${content.grNumber}.`),
      emailDetails([
        ['Goods receipt', content.grNumber],
        ['Date', content.returnDate],
        ['Plant', content.shopName],
        ['Your reference', content.supplierRef],
      ]),
      emailItemsTable(
        [
          { label: 'Item' },
          { label: 'Received', align: 'right' },
          { label: 'Returned', align: 'right' },
          { label: 'Reason' },
          { label: 'Photos', align: 'center' },
        ],
        content.lines.map((l) => [
          l.description ? `${l.code} – ${l.description}` : l.code,
          l.grnQuantity,
          l.returnQuantity,
          l.reason,
          l.imageCount,
        ]),
      ),
      content.remarks ? emailMultiline(`Notes: ${content.remarks}`) : '',
      emailParagraph('Please acknowledge this return notice so we can complete the stock adjustment.'),
      emailButton({ label: 'Acknowledge return notice', url: content.acknowledgementUrl }),
      emailLinkFallback(content.acknowledgementUrl),
      emailParagraph(`Thank you, ${content.companyName}`),
    ].join(''),
  });
}
