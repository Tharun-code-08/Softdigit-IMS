import { emailButton, emailCallout, emailDetails, emailLinkFallback, emailParagraph } from './design/components';
import { emailTextFooter, renderEmailLayout } from './design/layout';

export type SupplierDeletionEmailContent = {
  supplierName: string;
  supplierCode: string;
  requestedByName: string;
  confirmUrl: string;
  rfqCount: number;
  quotationCount: number;
  contractCount: number;
  purchaseOrderCount: number;
};

export function supplierDeletionSubject(supplierName: string): string {
  return `Confirm deleting supplier ${supplierName} – SoftdigitIMS`;
}

export function supplierDeletionText(content: SupplierDeletionEmailContent): string {
  return [
    'Deleting a supplier needs your confirmation.',
    '',
    `Supplier: ${content.supplierName} (${content.supplierCode})`,
    `Requested by: ${content.requestedByName}`,
    '',
    'Linked records (they stay in history after deletion):',
    `  RFQ invitations: ${content.rfqCount}`,
    `  Supplier quotations: ${content.quotationCount}`,
    `  Contracts: ${content.contractCount}`,
    `  Purchase orders (by name): ${content.purchaseOrderCount}`,
    '',
    'Confirm deletion:',
    content.confirmUrl,
    '',
    'This link expires in 48 hours. If you did not expect this, ignore this email and nothing is deleted.',
    emailTextFooter({ kind: 'account' }),
  ].join('\n');
}

export function supplierDeletionHtml(content: SupplierDeletionEmailContent): string {
  return renderEmailLayout({
    kind: 'account',
    title: 'Confirm supplier deletion',
    subtitle: `${content.supplierName} (${content.supplierCode})`,
    preheader: `${content.requestedByName} asked to delete supplier ${content.supplierName}.`,
    bodyHtml: [
      emailParagraph(`${content.requestedByName} asked to delete this supplier. It needs your confirmation.`),
      emailDetails([
        ['RFQ invitations', content.rfqCount],
        ['Quotations', content.quotationCount],
        ['Contracts', content.contractCount],
        ['Purchase orders', content.purchaseOrderCount],
      ]),
      emailParagraph('These records stay in history; the supplier is removed from active lists.'),
      emailButton({ label: 'Confirm deletion', url: content.confirmUrl }),
      emailCallout('The link expires in 48 hours. If you did not expect this, ignore this email and nothing is deleted.', 'warning'),
      emailLinkFallback(content.confirmUrl),
    ].join(''),
  });
}
