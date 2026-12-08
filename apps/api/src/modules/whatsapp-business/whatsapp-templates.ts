import type { WhatsAppDocumentKind } from './whatsapp-business.constants';

/** What a document's message says, filled from the document when it is sent. */
export type DocumentMessageFacts = {
  customerName: string;
  documentNumber: string;
  businessName: string;
  amount: string;
  /** Payment receipts only: the invoice the payment was for. */
  invoiceNumber?: string;
};

type TemplateDefinition = {
  name: string;
  /** Body text with numbered placeholders, as Meta stores it. */
  body: string;
  /** The placeholders' values, in order. */
  values: (facts: DocumentMessageFacts) => string[];
  example: string[];
};

/**
 * The templates created in each workspace's own WhatsApp Business account: Utility category,
 * a PDF header and a short body. The names carry a version, so a changed wording becomes a new
 * template instead of editing an approved one.
 */
export const WHATSAPP_TEMPLATE_LANGUAGE = 'en';

export const WHATSAPP_DOCUMENT_TEMPLATES: Record<WhatsAppDocumentKind, TemplateDefinition> = {
  invoice: {
    name: 'softdigit_invoice_v1',
    body: 'Hello {{1}}, your invoice {{2}} from {{3}} for {{4}} is attached. Thank you for your business.',
    values: (f) => [f.customerName, f.documentNumber, f.businessName, f.amount],
    example: ['Ravi', 'INV-1042', 'Ram Stores', '₹2,500.00'],
  },
  payment: {
    name: 'softdigit_payment_receipt_v1',
    body: 'Hello {{1}}, we have received your payment of {{2}} for invoice {{3}}. Your receipt {{4}} from {{5}} is attached. Thank you.',
    values: (f) => [f.customerName, f.amount, f.invoiceNumber ?? '-', f.documentNumber, f.businessName],
    example: ['Ravi', '₹2,500.00', 'INV-1042', 'RCPT-0311', 'Ram Stores'],
  },
  'sales-order': {
    name: 'softdigit_sales_order_v1',
    body: 'Hello {{1}}, your order {{2}} with {{3}} for {{4}} is confirmed. The order confirmation is attached.',
    values: (f) => [f.customerName, f.documentNumber, f.businessName, f.amount],
    example: ['Ravi', 'SO-0087', 'Ram Stores', '₹12,400.00'],
  },
  'sales-quotation': {
    name: 'softdigit_quotation_v1',
    body: 'Hello {{1}}, here is quotation {{2}} from {{3}} for {{4}}. The quotation is attached for your review.',
    values: (f) => [f.customerName, f.documentNumber, f.businessName, f.amount],
    example: ['Ravi', 'QT-0042', 'Ram Stores', '₹8,750.00'],
  },
  'pos-bill': {
    name: 'softdigit_pos_bill_v1',
    body: 'Hello {{1}}, your bill {{2}} from {{3}} for {{4}} is attached. Thank you for shopping with us.',
    values: (f) => [f.customerName, f.documentNumber, f.businessName, f.amount],
    example: ['Ravi', 'INV-1042', 'Ram Stores', '₹450.00'],
  },
};

/** Meta refuses empty or multi-line parameter values, and long ones. */
export function cleanParameter(value: string): string {
  const text = String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/ {4,}/g, '   ').trim();
  return (text || '-').slice(0, 200);
}

/** The template's create request for Meta (needs an uploaded sample PDF's handle for the header). */
export function templateCreateRequest(kind: WhatsAppDocumentKind, headerHandle: string) {
  const def = WHATSAPP_DOCUMENT_TEMPLATES[kind];
  return {
    name: def.name,
    language: WHATSAPP_TEMPLATE_LANGUAGE,
    category: 'UTILITY',
    components: [
      { type: 'HEADER', format: 'DOCUMENT', example: { header_handle: [headerHandle] } },
      { type: 'BODY', text: def.body, example: { body_text: [def.example] } },
    ],
  };
}

/** The send request for a document: the uploaded PDF in the header, the facts in the body. */
export function templateSendComponents(kind: WhatsAppDocumentKind, mediaId: string, filename: string, facts: DocumentMessageFacts) {
  const def = WHATSAPP_DOCUMENT_TEMPLATES[kind];
  return [
    { type: 'header', parameters: [{ type: 'document', document: { id: mediaId, filename } }] },
    { type: 'body', parameters: def.values(facts).map((text) => ({ type: 'text', text: cleanParameter(text) })) },
  ];
}

/**
 * A one-page PDF Meta is shown as the header example when a template is submitted for review.
 * Built once; it says only that the real document is attached here.
 */
export function samplePdf(): Buffer {
  const text = 'Sample document - the real invoice or receipt PDF is attached here.';
  const stream = `BT /F1 14 Tf 72 720 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}
