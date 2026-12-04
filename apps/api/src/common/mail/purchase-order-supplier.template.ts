import { emailCallout, emailDetails, emailGreeting, emailItemsTable, emailMultiline, emailParagraph, emailParagraphHtml, emailStrong } from './design/components';
import { emailTextFooter, renderEmailLayout } from './design/layout';

export type PurchaseOrderLine = {
  code: string;
  description: string;
  quantity: string;
  uom: string;
  unitPrice: string;
  lineValue: string;
};

export type PurchaseOrderEmailContent = {
  supplierName: string;
  poNumber: string;
  poDate: string;
  shopName: string;
  remarks: string | null;
  totalValue: string;
  companyName: string;
  lines: PurchaseOrderLine[];
};

export function purchaseOrderSubject(content: PurchaseOrderEmailContent): string {
  return `Purchase order ${content.poNumber} from ${content.companyName}`;
}

export function purchaseOrderText(content: PurchaseOrderEmailContent): string {
  const lines = [
    `Hello ${content.supplierName},`,
    '',
    `Please find our purchase order ${content.poNumber} dated ${content.poDate} attached as a PDF.`,
    `Plant: ${content.shopName}`,
    '',
    'Line items:',
  ];
  content.lines.forEach((line) => {
    lines.push(`• ${line.code} – ${line.description} – ${line.quantity} ${line.uom} @ ${line.unitPrice}`);
  });
  lines.push('', `Total: ${content.totalValue}`);
  if (content.remarks) lines.push('', `Notes: ${content.remarks}`);
  lines.push('', 'Thank you,', content.companyName, emailTextFooter({ kind: 'workspace', workspaceName: content.companyName }));
  return lines.join('\n');
}

export function purchaseOrderHtml(content: PurchaseOrderEmailContent): string {
  return renderEmailLayout({
    kind: 'workspace',
    workspaceName: content.companyName,
    title: `Purchase order ${content.poNumber}`,
    preheader: `Purchase order ${content.poNumber} for ${content.totalValue}, PDF attached.`,
    bodyHtml: [
      emailGreeting(content.supplierName),
      emailParagraphHtml(`Please find our purchase order ${emailStrong(content.poNumber)} below.`),
      emailCallout(`The official purchase order PDF (${content.poNumber}.pdf) is attached to this email.`),
      emailDetails([
        ['Date', content.poDate],
        ['Plant', content.shopName],
      ]),
      emailItemsTable(
        [
          { label: 'Item' },
          { label: 'Qty', align: 'right' },
          { label: 'Rate', align: 'right' },
          { label: 'Value', align: 'right' },
        ],
        content.lines.map((l) => [`${l.code} – ${l.description}`, `${l.quantity} ${l.uom}`, l.unitPrice, l.lineValue]),
        ['Total', content.totalValue],
      ),
      content.remarks ? emailMultiline(`Notes: ${content.remarks}`) : '',
      emailParagraph('Thank you,'),
      emailParagraph(content.companyName),
    ].join(''),
  });
}
