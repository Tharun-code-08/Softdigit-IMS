import { emailButton, emailDetails, emailGreeting, emailItemsTable, emailMultiline, emailParagraph } from './design/components';
import { EMAIL_BODY_END, emailTextFooter, renderEmailLayout } from './design/layout';

export type SalesQuotationLine = {
  code: string;
  description: string;
  quantity: string;
  uom: string;
  unitPrice: string;
  lineValue: string;
};

export type SalesQuotationEmailContent = {
  customerName: string;
  quoteNumber: string;
  quoteDate: string;
  validUntil: string | null;
  shopName: string;
  remarks: string | null;
  lines: SalesQuotationLine[];
  totalValue: string;
  companyName: string;
  portalUrl?: string | null;
  isRevision?: boolean;
};

export function salesQuotationSubject(content: SalesQuotationEmailContent): string {
  return `${content.isRevision ? 'Revised quotation' : 'Quotation'} ${content.quoteNumber} from ${content.companyName}`;
}

export function salesQuotationPortalCtaHtml(portalUrl: string, isRevision = false): string {
  return [
    emailButton({ label: isRevision ? 'Review revised quotation' : 'Review and respond', url: portalUrl }),
    emailParagraph('Accept the quotation or send your target price. No sign-in needed.'),
  ].join('');
}

/** Adds the "review and respond" button to a business's own edited email when it left the link out. */
export function ensureSalesQuotationPortalCta(html: string, portalUrl: string | null | undefined, isRevision = false): string {
  const url = portalUrl?.trim();
  if (!url || html.includes(url)) return html;
  const cta = salesQuotationPortalCtaHtml(url, isRevision);
  if (html.includes(EMAIL_BODY_END)) return html.replace(EMAIL_BODY_END, `${cta}${EMAIL_BODY_END}`);
  if (/<\/body>/i.test(html)) return html.replace(/<\/body>/i, `${cta}</body>`);
  return `${cta}${html}`;
}

export function ensureSalesQuotationPortalText(text: string, portalUrl: string | null | undefined): string {
  const url = portalUrl?.trim();
  if (!url || text.includes(url)) return text;
  return `${text.replace(/\s*$/, '')}\n\nReview and respond online:\n${url}\n`;
}

export function salesQuotationText(content: SalesQuotationEmailContent): string {
  const lines = [
    `Dear ${content.customerName},`,
    '',
    `Please find below our ${content.isRevision ? 'revised ' : ''}quotation ${content.quoteNumber} dated ${content.quoteDate}.`,
    content.validUntil ? `Valid until: ${content.validUntil}` : '',
    content.shopName ? `Plant: ${content.shopName}` : '',
    '',
    'Line items:',
    ...content.lines.map((l) => `  • ${l.code} – ${l.description}: ${l.quantity} ${l.uom} @ ${l.unitPrice} = ${l.lineValue}`),
    '',
    `Grand total: ${content.totalValue}`,
    content.remarks ? `\nNotes:\n${content.remarks}` : '',
    '',
    content.portalUrl ? `Review and respond online:\n${content.portalUrl}\n` : '',
    'Thank you for your business.',
    content.companyName,
    emailTextFooter({ kind: 'workspace', workspaceName: content.companyName }),
  ].filter(Boolean);
  return lines.join('\n');
}

export function salesQuotationHtml(content: SalesQuotationEmailContent): string {
  return renderEmailLayout({
    kind: 'workspace',
    workspaceName: content.companyName,
    title: content.isRevision ? 'Revised quotation' : 'Quotation',
    subtitle: content.quoteNumber,
    preheader: `${content.isRevision ? 'Revised quotation' : 'Quotation'} ${content.quoteNumber} for ${content.totalValue}${content.validUntil ? `, valid until ${content.validUntil}` : ''}.`,
    bodyHtml: [
      emailGreeting(content.customerName, 'Dear'),
      emailParagraph(
        content.isRevision
          ? 'We have prepared a revised quotation based on your feedback. Please review the updated details below.'
          : 'Thank you for your interest. Please review the quotation details below.',
      ),
      content.portalUrl ? salesQuotationPortalCtaHtml(content.portalUrl, content.isRevision ?? false) : '',
      emailDetails([
        ['Quote date', content.quoteDate],
        ['Valid until', content.validUntil],
        ['Plant', content.shopName],
      ]),
      emailItemsTable(
        [
          { label: 'Item' },
          { label: 'Qty', align: 'right' },
          { label: 'Unit price', align: 'right' },
          { label: 'Amount', align: 'right' },
        ],
        content.lines.map((l) => [`${l.code} – ${l.description}`, `${l.quantity} ${l.uom}`, l.unitPrice, l.lineValue]),
        ['Grand total', content.totalValue],
      ),
      content.remarks ? emailMultiline(`Notes:\n${content.remarks}`) : '',
      emailParagraph(
        content.portalUrl
          ? 'Use the button above to accept this quotation or ask for revised pricing.'
          : 'If you have any questions, reply to this email.',
      ),
      emailParagraph(`Thank you for your business, ${content.companyName}`),
    ].join(''),
  });
}
