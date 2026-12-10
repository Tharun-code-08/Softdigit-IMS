import {
  purchaseOrderHtml,
  purchaseOrderSubject,
  purchaseOrderText,
  type PurchaseOrderEmailContent,
} from '../../common/mail/purchase-order-supplier.template';
import {
  returnNoticeHtml,
  returnNoticeSubject,
  returnNoticeText,
  type ReturnNoticeEmailContent,
} from '../../common/mail/return-notice.template';
import {
  rfqInviteHtml,
  rfqInviteSubject,
  rfqInviteText,
  type RfqInviteEmailContent,
} from '../../common/mail/rfq-invite.template';
import {
  salesQuotationHtml,
  salesQuotationSubject,
  salesQuotationText,
  type SalesQuotationEmailContent,
} from '../../common/mail/sales-quotation.template';
import {
  invoiceCreatedHtml,
  invoiceCreatedSubject,
  invoiceCreatedText,
  paymentReceivedHtml,
  paymentReceivedSubject,
  paymentReceivedText,
  salesOrderCustomerHtml,
  salesOrderCustomerSubject,
  salesOrderCustomerText,
  supplierBillIssuedHtml,
  supplierBillIssuedSubject,
  supplierBillIssuedText,
  supplierPaymentRecordedHtml,
  supplierPaymentRecordedSubject,
  supplierPaymentRecordedText,
  documentNoticeHtml,
  documentNoticeSubject,
  documentNoticeText,
  type DocumentNoticeEmailContent,
  goodsReceiptSupplierHtml,
  goodsReceiptSupplierSubject,
  goodsReceiptSupplierText,
  type GoodsReceiptSupplierEmailContent,
  type InvoiceCreatedEmailContent,
  type PaymentReceivedEmailContent,
  type SalesOrderCustomerEmailContent,
  type SupplierBillIssuedEmailContent,
  type SupplierPaymentRecordedEmailContent,
} from '../../common/mail/transactional-email.templates';
import {
  userInviteHtml,
  userInviteSubject,
  userInviteText,
  type UserInviteEmailContent,
} from '../../common/mail/user-invite.template';
import type { EmailTemplateId } from './email-notifications.constants';
import type { EmailNotificationsService } from './email-notifications.service';

export async function prepareOutboundTemplate(
  service: EmailNotificationsService,
  shopId: string | null | undefined,
  templateId: EmailTemplateId,
  defaults: { subject: string; text: string; html: string },
  context: Record<string, string | number | null | undefined>,
) {
  return service.prepareTemplateForShop(shopId, templateId, defaults, context);
}

/** companyName: the business sending the RFQ (its shop name, as on the RFQ PDF). */
export function rfqInviteDefaults(content: RfqInviteEmailContent, companyName: string) {
  const withCompany = { ...content, companyName };
  return {
    subject: rfqInviteSubject(withCompany),
    text: rfqInviteText(withCompany),
    html: rfqInviteHtml(withCompany),
    context: {
      supplier_name: content.supplierName,
      rfq_number: content.rfqNumber,
      rfq_title: content.rfqTitle,
      deadline: content.deadline ?? '',
      portal_url: content.portalUrl,
      access_code: content.accessCode,
      company_name: companyName,
    },
  };
}

export function purchaseOrderDefaults(content: PurchaseOrderEmailContent) {
  return {
    subject: purchaseOrderSubject(content),
    text: purchaseOrderText(content),
    html: purchaseOrderHtml(content),
    context: {
      supplier_name: content.supplierName,
      po_number: content.poNumber,
      po_date: content.poDate,
      shop_name: content.shopName,
      total_value: content.totalValue,
      company_name: content.companyName,
    },
  };
}

export function salesQuotationDefaults(content: SalesQuotationEmailContent) {
  return {
    subject: salesQuotationSubject(content),
    text: salesQuotationText(content),
    html: salesQuotationHtml(content),
    context: {
      customer_name: content.customerName,
      quote_number: content.quoteNumber,
      quote_date: content.quoteDate,
      valid_until: content.validUntil ?? '',
      total_amount: content.totalValue,
      company_name: content.companyName,
      portal_url: content.portalUrl ?? '',
    },
  };
}

export function returnNoticeDefaults(content: ReturnNoticeEmailContent) {
  return {
    subject: returnNoticeSubject(content),
    text: returnNoticeText(content),
    html: returnNoticeHtml(content),
    context: {
      supplier_name: content.supplierName,
      return_number: content.returnNumber,
      gr_number: content.grNumber,
      company_name: content.companyName,
    },
  };
}

export function userInviteDefaults(content: UserInviteEmailContent) {
  return {
    subject: userInviteSubject(content.companyName),
    text: userInviteText(content),
    html: userInviteHtml(content),
    context: {
      invitee_name: content.inviteeName ?? '',
      invitee_email: content.inviteeEmail,
      inviter_name: content.inviterName,
      role_name: content.roleName,
      shop_name: content.shopName ?? '',
      invite_url: content.inviteUrl,
      company_name: content.companyName,
    },
  };
}

export function invoiceCreatedDefaults(content: InvoiceCreatedEmailContent) {
  return {
    subject: invoiceCreatedSubject(content),
    text: invoiceCreatedText(content),
    html: invoiceCreatedHtml(content),
    context: {
      customer_name: content.customerName,
      invoice_number: content.invoiceNumber,
      invoice_date: content.invoiceDate,
      due_date: content.dueDate,
      total_amount: content.totalAmount,
      company_name: content.companyName,
    },
  };
}

export function paymentReceivedDefaults(content: PaymentReceivedEmailContent) {
  return {
    subject: paymentReceivedSubject(content),
    text: paymentReceivedText(content),
    html: paymentReceivedHtml(content),
    context: {
      customer_name: content.customerName,
      invoice_number: content.invoiceNumber,
      receipt_number: content.receiptNumber,
      amount_paid: content.amountPaid,
      balance_due: content.balanceDue,
      payment_type: content.paymentType,
      company_name: content.companyName,
    },
  };
}

export function salesOrderCustomerDefaults(content: SalesOrderCustomerEmailContent) {
  return {
    subject: salesOrderCustomerSubject(content),
    text: salesOrderCustomerText(content),
    html: salesOrderCustomerHtml(content),
    context: {
      customer_name: content.customerName,
      so_number: content.soNumber,
      order_date: content.orderDate,
      expected_date: content.expectedDate,
      total_amount: content.totalAmount,
      shop_name: content.shopName,
      company_name: content.companyName,
    },
  };
}

export function supplierBillIssuedDefaults(content: SupplierBillIssuedEmailContent) {
  return {
    subject: supplierBillIssuedSubject(content),
    text: supplierBillIssuedText(content),
    html: supplierBillIssuedHtml(content),
    context: {
      supplier_name: content.supplierName,
      bill_number: content.billNumber,
      bill_date: content.billDate,
      due_date: content.dueDate,
      total_amount: content.totalAmount,
      po_number: content.poNumber,
      company_name: content.companyName,
    },
  };
}

export function supplierPaymentRecordedDefaults(content: SupplierPaymentRecordedEmailContent) {
  return {
    subject: supplierPaymentRecordedSubject(content),
    text: supplierPaymentRecordedText(content),
    html: supplierPaymentRecordedHtml(content),
    context: {
      supplier_name: content.supplierName,
      bill_number: content.billNumber,
      payment_number: content.paymentNumber,
      amount_paid: content.amountPaid,
      balance_due: content.balanceDue,
      payment_type: content.paymentType,
      company_name: content.companyName,
    },
  };
}

export function goodsReceiptSupplierDefaults(content: GoodsReceiptSupplierEmailContent) {
  return {
    subject: goodsReceiptSupplierSubject(content),
    text: goodsReceiptSupplierText(content),
    html: goodsReceiptSupplierHtml(content),
    context: {
      supplier_name: content.supplierName,
      gr_number: content.grNumber,
      gr_date: content.grDate,
      shop_name: content.shopName,
      total_value: content.totalAmount,
      po_number: content.poNumber,
      company_name: content.companyName,
    },
  };
}

/** A credit note sent to the customer it was issued to. */
export function creditNoteDefaults(args: {
  customerName: string;
  creditNoteNumber: string;
  creditDate: string;
  amount: string;
  invoiceNumber: string | null;
  companyName: string;
}) {
  const content: DocumentNoticeEmailContent = {
    recipientName: args.customerName,
    documentLabel: 'Credit note',
    documentNumber: args.creditNoteNumber,
    headline: `Credit note ${args.creditNoteNumber} dated ${args.creditDate} has been issued to you.`,
    details: [
      ['Amount', args.amount],
      ...(args.invoiceNumber ? ([['Against invoice', args.invoiceNumber]] as Array<[string, string]>) : []),
    ],
    companyName: args.companyName,
  };
  return {
    subject: documentNoticeSubject(content),
    text: documentNoticeText(content),
    html: documentNoticeHtml(content),
    context: {
      customer_name: args.customerName,
      credit_note_number: args.creditNoteNumber,
      credit_date: args.creditDate,
      amount: args.amount,
      invoice_number: args.invoiceNumber ?? '',
      company_name: args.companyName,
    },
  };
}

/** A statement of account sent to a customer (their balance) or a supplier (what is owed to them). */
export function partyStatementDefaults(args: {
  side: 'customer' | 'supplier';
  partyName: string;
  period: string;
  openingBalance: string;
  closingBalance: string;
  companyName: string;
}) {
  const content: DocumentNoticeEmailContent = {
    recipientName: args.partyName,
    documentLabel: 'Statement of account',
    documentNumber: args.period,
    headline:
      args.side === 'customer'
        ? `Your statement of account for ${args.period} is attached.`
        : `Our statement of account with you for ${args.period} is attached. Please tell us if anything does not match your records.`,
    details: [
      ['Opening balance', args.openingBalance],
      ['Closing balance', args.closingBalance],
    ],
    companyName: args.companyName,
  };
  return {
    subject: `Statement of account ${args.period} from ${args.companyName}`,
    text: documentNoticeText(content),
    html: documentNoticeHtml(content),
    context: {
      [args.side === 'customer' ? 'customer_name' : 'supplier_name']: args.partyName,
      period: args.period,
      opening_balance: args.openingBalance,
      closing_balance: args.closingBalance,
      company_name: args.companyName,
    },
  };
}
