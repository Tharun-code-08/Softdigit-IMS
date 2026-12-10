import { emailDetails, emailGreeting, emailMultiline, emailParagraph, emailParagraphHtml, emailStrong } from './design/components';
import { emailTextFooter, renderEmailLayout } from './design/layout';
import { renderNoticeEmail, type RenderedEmail } from './design/notice';
import { escapeHtml } from './escape-html';

/**
 * Documents a business sends to its own customers and suppliers. Each is sent as that business:
 * its name heads the email and signs it, and replies go to it.
 */

function workspaceText(lines: Array<string | null | undefined | false>, companyName: string): string {
  return [...lines.filter((line): line is string => typeof line === 'string'), emailTextFooter({ kind: 'workspace', workspaceName: companyName })].join('\n');
}

function workspaceEmail(args: { companyName: string; title: string; preheader: string; body: string[] }): string {
  return renderEmailLayout({
    kind: 'workspace',
    workspaceName: args.companyName,
    title: args.title,
    preheader: args.preheader,
    bodyHtml: args.body.join(''),
  });
}

export type InvoiceCreatedEmailContent = {
  customerName: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string;
  totalAmount: string;
  companyName: string;
};

export function invoiceCreatedSubject(content: InvoiceCreatedEmailContent): string {
  return `Invoice ${content.invoiceNumber} from ${content.companyName}`;
}

export function invoiceCreatedText(content: InvoiceCreatedEmailContent): string {
  return workspaceText(
    [
      `Dear ${content.customerName},`,
      '',
      `Invoice ${content.invoiceNumber} dated ${content.invoiceDate} has been raised.`,
      `Due date: ${content.dueDate}`,
      `Amount: ${content.totalAmount}`,
      '',
      'Thank you,',
      content.companyName,
    ],
    content.companyName,
  );
}

export function invoiceCreatedHtml(content: InvoiceCreatedEmailContent): string {
  return workspaceEmail({
    companyName: content.companyName,
    title: `Invoice ${content.invoiceNumber}`,
    preheader: `${content.totalAmount} due on ${content.dueDate}.`,
    body: [
      emailGreeting(content.customerName, 'Dear'),
      emailParagraphHtml(`Invoice ${emailStrong(content.invoiceNumber)} dated ${escapeHtml(content.invoiceDate)} has been raised.`),
      emailDetails([
        ['Amount', content.totalAmount],
        ['Due date', content.dueDate],
      ]),
      emailParagraph(`Thank you, ${content.companyName}`),
    ],
  });
}

export type PaymentReceivedEmailContent = {
  customerName: string;
  invoiceNumber: string;
  receiptNumber: string;
  amountPaid: string;
  balanceDue: string;
  paymentType: string;
  companyName: string;
};

export function paymentReceivedSubject(content: PaymentReceivedEmailContent): string {
  return `Payment received for invoice ${content.invoiceNumber} – ${content.companyName}`;
}

export function paymentReceivedText(content: PaymentReceivedEmailContent): string {
  return workspaceText(
    [
      `Dear ${content.customerName},`,
      '',
      `We received ${content.paymentType} payment of ${content.amountPaid} against invoice ${content.invoiceNumber}.`,
      `Receipt: ${content.receiptNumber}`,
      `Balance due: ${content.balanceDue}`,
      '',
      'Thank you,',
      content.companyName,
    ],
    content.companyName,
  );
}

export function paymentReceivedHtml(content: PaymentReceivedEmailContent): string {
  return workspaceEmail({
    companyName: content.companyName,
    title: 'Payment received',
    preheader: `We received ${content.amountPaid} against invoice ${content.invoiceNumber}.`,
    body: [
      emailGreeting(content.customerName, 'Dear'),
      emailParagraph(`We received your ${content.paymentType} payment against invoice ${content.invoiceNumber}. Thank you.`),
      emailDetails([
        ['Amount paid', content.amountPaid],
        ['Receipt', content.receiptNumber],
        ['Invoice', content.invoiceNumber],
        ['Balance due', content.balanceDue],
      ]),
      emailParagraph(`Thank you, ${content.companyName}`),
    ],
  });
}

export type SalesOrderCustomerEmailContent = {
  customerName: string;
  soNumber: string;
  orderDate: string;
  expectedDate: string;
  totalAmount: string;
  shopName: string;
  companyName: string;
};

export function salesOrderCustomerSubject(content: SalesOrderCustomerEmailContent): string {
  return `Sales order ${content.soNumber} from ${content.companyName}`;
}

export function salesOrderCustomerText(content: SalesOrderCustomerEmailContent): string {
  return workspaceText(
    [
      `Dear ${content.customerName},`,
      '',
      `Please find sales order ${content.soNumber} dated ${content.orderDate}.`,
      `Expected date: ${content.expectedDate}`,
      `Plant: ${content.shopName}`,
      `Total: ${content.totalAmount}`,
      '',
      'Thank you,',
      content.companyName,
    ],
    content.companyName,
  );
}

export function salesOrderCustomerHtml(content: SalesOrderCustomerEmailContent): string {
  return workspaceEmail({
    companyName: content.companyName,
    title: `Sales order ${content.soNumber}`,
    preheader: `Order ${content.soNumber} for ${content.totalAmount}, expected ${content.expectedDate}.`,
    body: [
      emailGreeting(content.customerName, 'Dear'),
      emailParagraph('Thank you for your order. Here are the details.'),
      emailDetails([
        ['Order date', content.orderDate],
        ['Expected date', content.expectedDate],
        ['Plant', content.shopName],
        ['Total', content.totalAmount],
      ]),
      emailParagraph(`Thank you, ${content.companyName}`),
    ],
  });
}

export type SupplierBillIssuedEmailContent = {
  supplierName: string;
  billNumber: string;
  billDate: string;
  dueDate: string;
  totalAmount: string;
  poNumber: string;
  companyName: string;
};

export function supplierBillIssuedSubject(content: SupplierBillIssuedEmailContent): string {
  return `Bill ${content.billNumber} recorded by ${content.companyName}`;
}

export function supplierBillIssuedText(content: SupplierBillIssuedEmailContent): string {
  return workspaceText(
    [
      `Hello ${content.supplierName},`,
      '',
      `Supplier bill ${content.billNumber} dated ${content.billDate} has been recorded.`,
      `Due date: ${content.dueDate}`,
      content.poNumber ? `Purchase order: ${content.poNumber}` : null,
      `Amount: ${content.totalAmount}`,
      '',
      content.companyName,
    ],
    content.companyName,
  );
}

export function supplierBillIssuedHtml(content: SupplierBillIssuedEmailContent): string {
  return workspaceEmail({
    companyName: content.companyName,
    title: `Bill ${content.billNumber} recorded`,
    preheader: `${content.totalAmount}, due ${content.dueDate}.`,
    body: [
      emailGreeting(content.supplierName),
      emailParagraph(`We have recorded your bill ${content.billNumber} dated ${content.billDate}.`),
      emailDetails([
        ['Amount', content.totalAmount],
        ['Due date', content.dueDate],
        ['Purchase order', content.poNumber],
      ]),
      emailParagraph(content.companyName),
    ],
  });
}

export type SupplierPaymentRecordedEmailContent = {
  supplierName: string;
  billNumber: string;
  paymentNumber: string;
  amountPaid: string;
  balanceDue: string;
  paymentType: string;
  companyName: string;
};

export function supplierPaymentRecordedSubject(content: SupplierPaymentRecordedEmailContent): string {
  return `Payment for bill ${content.billNumber} from ${content.companyName}`;
}

export function supplierPaymentRecordedText(content: SupplierPaymentRecordedEmailContent): string {
  return workspaceText(
    [
      `Hello ${content.supplierName},`,
      '',
      `We recorded ${content.paymentType} payment of ${content.amountPaid} against bill ${content.billNumber}.`,
      `Payment ref: ${content.paymentNumber}`,
      `Balance due: ${content.balanceDue}`,
      '',
      content.companyName,
    ],
    content.companyName,
  );
}

export function supplierPaymentRecordedHtml(content: SupplierPaymentRecordedEmailContent): string {
  return workspaceEmail({
    companyName: content.companyName,
    title: 'Payment sent',
    preheader: `${content.amountPaid} paid against bill ${content.billNumber}.`,
    body: [
      emailGreeting(content.supplierName),
      emailParagraph(`We recorded a ${content.paymentType} payment against your bill ${content.billNumber}.`),
      emailDetails([
        ['Amount paid', content.amountPaid],
        ['Payment reference', content.paymentNumber],
        ['Bill', content.billNumber],
        ['Balance due', content.balanceDue],
      ]),
      emailParagraph(content.companyName),
    ],
  });
}

export type PaymentReminderEmailContent = {
  customerName: string;
  invoiceNumber: string;
  dueDate: string;
  daysUntilDue: string;
  balanceDue: string;
  companyName: string;
};

export function paymentReminderSubject(content: PaymentReminderEmailContent): string {
  return `Reminder: invoice ${content.invoiceNumber} is due on ${content.dueDate}`;
}

export function paymentReminderText(content: PaymentReminderEmailContent): string {
  return workspaceText(
    [
      `Dear ${content.customerName},`,
      '',
      `This is a reminder that invoice ${content.invoiceNumber} is due in ${content.daysUntilDue} day(s) on ${content.dueDate}.`,
      `Balance due: ${content.balanceDue}`,
      '',
      'Thank you,',
      content.companyName,
    ],
    content.companyName,
  );
}

export function paymentReminderHtml(content: PaymentReminderEmailContent): string {
  return workspaceEmail({
    companyName: content.companyName,
    title: 'Payment reminder',
    preheader: `Invoice ${content.invoiceNumber}: ${content.balanceDue} due on ${content.dueDate}.`,
    body: [
      emailGreeting(content.customerName, 'Dear'),
      emailParagraph(`This is a friendly reminder that invoice ${content.invoiceNumber} is due in ${content.daysUntilDue} day(s).`),
      emailDetails([
        ['Invoice', content.invoiceNumber],
        ['Due date', content.dueDate],
        ['Balance due', content.balanceDue],
      ]),
      emailParagraph('If you have already paid, thank you, and please ignore this reminder.'),
      emailParagraph(`Thank you, ${content.companyName}`),
    ],
  });
}

export type InternalAlertEmailContent = {
  title: string;
  message: string;
  companyName: string;
};

export type GoodsReceiptSupplierEmailContent = {
  supplierName: string;
  grNumber: string;
  grDate: string;
  shopName: string;
  totalAmount: string;
  poNumber: string;
  companyName: string;
};

export function goodsReceiptSupplierSubject(content: GoodsReceiptSupplierEmailContent): string {
  return `Goods received: ${content.grNumber} – ${content.companyName}`;
}

export function goodsReceiptSupplierText(content: GoodsReceiptSupplierEmailContent): string {
  return workspaceText(
    [
      `Hello ${content.supplierName},`,
      '',
      `Goods receipt ${content.grNumber} dated ${content.grDate} has been posted for ${content.shopName}.`,
      `Purchase order: ${content.poNumber}`,
      `Total: ${content.totalAmount}`,
      '',
      content.companyName,
    ],
    content.companyName,
  );
}

export function goodsReceiptSupplierHtml(content: GoodsReceiptSupplierEmailContent): string {
  return workspaceEmail({
    companyName: content.companyName,
    title: 'Goods received',
    preheader: `Goods receipt ${content.grNumber} posted against ${content.poNumber}.`,
    body: [
      emailGreeting(content.supplierName),
      emailParagraph(`We have received your goods and posted goods receipt ${content.grNumber}.`),
      emailDetails([
        ['Goods receipt', content.grNumber],
        ['Date', content.grDate],
        ['Plant', content.shopName],
        ['Purchase order', content.poNumber],
        ['Total', content.totalAmount],
      ]),
      emailParagraph(content.companyName),
    ],
  });
}

/** Alerts for the business's own team (low stock, overdue invoices). Sent by SoftdigitIMS, not as the business. */
export function internalAlertSubject(content: InternalAlertEmailContent): string {
  return `${content.title} – ${content.companyName}`;
}

export function internalAlertText(content: InternalAlertEmailContent): string {
  return [content.title, '', content.message, '', content.companyName, emailTextFooter({ kind: 'account' })].join('\n');
}

export function internalAlertHtml(content: InternalAlertEmailContent): string {
  return renderEmailLayout({
    kind: 'account',
    title: content.title,
    subtitle: content.companyName,
    preheader: content.message.slice(0, 120),
    bodyHtml: emailMultiline(content.message),
  });
}

export type StatementEmailContent = {
  customerName: string;
  periodFrom: string;
  periodTo: string;
  /** Positive: the customer owes it; negative: it is in the customer's favour. */
  closingBalance: string;
  inFavourOfCustomer: boolean;
  companyName: string;
};

export function statementEmail(content: StatementEmailContent): RenderedEmail {
  const balance: [string, string] = content.inFavourOfCustomer ? ['In your favour', content.closingBalance] : ['Balance due', content.closingBalance];
  return renderNoticeEmail({
    kind: 'workspace',
    workspaceName: content.companyName,
    subject: `Statement of account from ${content.companyName}, ${content.periodFrom} to ${content.periodTo}`,
    title: 'Statement of account',
    subtitle: `${content.periodFrom} to ${content.periodTo}`,
    preheader: `${balance[0]}: ${balance[1]}. Statement PDF attached.`,
    greetingName: content.customerName,
    salutation: 'Dear',
    paragraphs: [`Please find your statement of account for ${content.periodFrom} to ${content.periodTo} attached.`],
    details: [balance],
    closing: ['Thank you,', content.companyName],
  });
}

export type PaymentRequestEmailContent = {
  customerName: string;
  invoiceNumber: string;
  amount: string;
  dueDate?: string | null;
  message?: string | null;
  companyName: string;
};

export function paymentRequestEmail(content: PaymentRequestEmailContent): RenderedEmail {
  return renderNoticeEmail({
    kind: 'workspace',
    workspaceName: content.companyName,
    subject: `Payment request for invoice ${content.invoiceNumber} from ${content.companyName}`,
    title: 'Payment request',
    preheader: `Please pay ${content.amount} against invoice ${content.invoiceNumber}.`,
    greetingName: content.customerName,
    salutation: 'Dear',
    paragraphs: [`Please pay ${content.amount} against invoice ${content.invoiceNumber}.`],
    details: [
      ['Invoice', content.invoiceNumber],
      ['Amount', content.amount],
      ['Due date', content.dueDate],
    ],
    note: content.message,
    closing: ['Thank you,', content.companyName],
  });
}

export type DunningEmailContent = {
  subjectPrefix: string;
  leadLine: string;
  invoiceNumber: string;
  balanceDue: string;
  companyName: string;
};

export function dunningEmail(content: DunningEmailContent): RenderedEmail {
  return renderNoticeEmail({
    kind: 'workspace',
    workspaceName: content.companyName,
    subject: `${content.subjectPrefix}: invoice ${content.invoiceNumber} from ${content.companyName}`,
    title: content.subjectPrefix,
    preheader: `Invoice ${content.invoiceNumber} has ${content.balanceDue} outstanding.`,
    paragraphs: [
      content.leadLine,
      `Invoice ${content.invoiceNumber} has an outstanding balance of ${content.balanceDue}. Please arrange payment at your earliest convenience.`,
    ],
    details: [
      ['Invoice', content.invoiceNumber],
      ['Balance due', content.balanceDue],
    ],
    callout: { text: 'If you have already paid, thank you, and please ignore this message.' },
    closing: [content.companyName],
  });
}

/** "4 Dec 2026, 11:30 am IST"; anything that is not a date is shown as given. */
function readableSentAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const shown = date.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
  return `${shown} IST`;
}

/** "Is my company's email working?": sent from the business's own sender to itself. */
export function senderTestEmail(content: { senderEmail: string; sentAt: string; companyName?: string | null }): RenderedEmail {
  return renderNoticeEmail({
    kind: 'workspace',
    workspaceName: content.companyName || undefined,
    subject: 'Test email from SoftdigitIMS',
    title: 'Your email is working',
    preheader: `This test came from ${content.senderEmail}.`,
    paragraphs: ['This test email reached you, so your company can send email from SoftdigitIMS.'],
    details: [
      ['Sent from', content.senderEmail],
      ['Sent at', readableSentAt(content.sentAt)],
    ],
  });
}

/** A document sent as a PDF with a short note: a credit note, a statement of account. */
export type DocumentNoticeEmailContent = {
  recipientName: string;
  /** "Credit note", "Statement of account". */
  documentLabel: string;
  documentNumber: string;
  /** The one sentence that says what is attached. */
  headline: string;
  details: Array<[string, string]>;
  companyName: string;
};

export function documentNoticeSubject(content: DocumentNoticeEmailContent): string {
  return `${content.documentLabel} ${content.documentNumber} from ${content.companyName}`;
}

export function documentNoticeText(content: DocumentNoticeEmailContent): string {
  return workspaceText(
    [
      `Dear ${content.recipientName},`,
      '',
      content.headline,
      ...content.details.map(([label, value]) => `${label}: ${value}`),
      '',
      'Thank you,',
      content.companyName,
    ],
    content.companyName,
  );
}

export function documentNoticeHtml(content: DocumentNoticeEmailContent): string {
  return workspaceEmail({
    companyName: content.companyName,
    title: content.documentLabel,
    preheader: content.headline,
    body: [
      emailGreeting(content.recipientName, 'Dear'),
      emailParagraph(content.headline),
      content.details.length ? emailDetails(content.details) : '',
      emailParagraph(`Thank you, ${content.companyName}`),
    ],
  });
}

export type PaymentOverdueEmailContent = {
  customerName: string;
  invoiceNumber: string;
  dueDate: string;
  daysOverdue: string;
  balanceDue: string;
  companyName: string;
};

export function paymentOverdueSubject(content: PaymentOverdueEmailContent): string {
  return `Overdue: invoice ${content.invoiceNumber} was due on ${content.dueDate}`;
}

export function paymentOverdueText(content: PaymentOverdueEmailContent): string {
  return workspaceText(
    [
      `Dear ${content.customerName},`,
      '',
      `Invoice ${content.invoiceNumber} was due on ${content.dueDate} and is ${content.daysOverdue} day(s) overdue.`,
      `Balance due: ${content.balanceDue}`,
      '',
      'If you have already paid, thank you, and please ignore this reminder. If not, please arrange payment soon.',
      '',
      'Thank you,',
      content.companyName,
    ],
    content.companyName,
  );
}

export function paymentOverdueHtml(content: PaymentOverdueEmailContent): string {
  return workspaceEmail({
    companyName: content.companyName,
    title: 'Payment overdue',
    preheader: `Invoice ${content.invoiceNumber}: ${content.balanceDue} was due on ${content.dueDate}.`,
    body: [
      emailGreeting(content.customerName, 'Dear'),
      emailParagraph(`Invoice ${content.invoiceNumber} was due on ${content.dueDate} and is ${content.daysOverdue} day(s) overdue.`),
      emailDetails([
        ['Invoice', content.invoiceNumber],
        ['Due date', content.dueDate],
        ['Balance due', content.balanceDue],
      ]),
      emailParagraph('If you have already paid, thank you, and please ignore this reminder. If not, please arrange payment soon.'),
      emailParagraph(`Thank you, ${content.companyName}`),
    ],
  });
}
