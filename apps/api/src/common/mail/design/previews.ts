import { mergeTemplateContent } from '../email-template.renderer';
import { backupDeliveryHtml, backupDeliverySubject, backupDeliveryText } from '../backup-delivery.template';
import { passwordResetLinkHtml, passwordResetLinkSubject, passwordResetLinkText } from '../password-reset-link.template';
import { passwordResetOtpHtml, passwordResetOtpSubject, passwordResetOtpText } from '../password-reset-otp.template';
import {
  newPhoneCodeHtml,
  newPhoneCodeSubject,
  newPhoneCodeText,
  newPhoneSignInHtml,
  newPhoneSignInSubject,
  newPhoneSignInText,
  phoneChangeHtml,
  phoneChangeSubject,
  phoneChangeText,
  phoneShareHtml,
  phoneShareSubject,
  phoneShareText,
  signupCodeHtml,
  signupCodeSubject,
  signupCodeText,
  stepUpCodeHtml,
  stepUpCodeSubject,
  stepUpCodeText,
} from '../phone-sign-in.template';
import { lifecycleEmailHtml, lifecycleEmailSubject, lifecycleEmailText } from '../platform/lifecycle-email.template';
import { renderPaymentReceipt } from '../platform/payment-receipt.template';
import { renderLeadAcknowledgement } from '../platform/sales-lead.template';
import { trialWelcomeHtml, trialWelcomeSubject, trialWelcomeText } from '../platform/trial-welcome.template';
import { senderVerificationOtpHtml, senderVerificationOtpSubject, senderVerificationOtpText } from '../sender-verification-otp.template';
import { supplierDeletionHtml, supplierDeletionSubject, supplierDeletionText } from '../supplier-deletion.template';
import {
  invoiceCreatedDefaults,
  purchaseOrderDefaults,
  returnNoticeDefaults,
  rfqInviteDefaults,
  salesQuotationDefaults,
  creditNoteDefaults,
  partyStatementDefaults,
  userInviteDefaults,
} from '../../../modules/email-notifications/email-notifications.outbound';
import {
  dunningEmail,
  goodsReceiptSupplierHtml,
  goodsReceiptSupplierSubject,
  goodsReceiptSupplierText,
  internalAlertHtml,
  internalAlertSubject,
  internalAlertText,
  paymentReceivedHtml,
  paymentReceivedSubject,
  paymentReceivedText,
  paymentOverdueHtml,
  paymentOverdueSubject,
  paymentOverdueText,
  paymentReminderHtml,
  paymentReminderSubject,
  paymentReminderText,
  paymentRequestEmail,
  salesOrderCustomerHtml,
  salesOrderCustomerSubject,
  salesOrderCustomerText,
  senderTestEmail,
  statementEmail,
  supplierBillIssuedHtml,
  supplierBillIssuedSubject,
  supplierBillIssuedText,
  supplierPaymentRecordedHtml,
  supplierPaymentRecordedSubject,
  supplierPaymentRecordedText,
} from '../transactional-email.templates';
import { describeAccountEmail, type AccountEmail } from '../account-email.template';
import { emailChangeCodeEmail, emailChangeLinkEmail } from '../email-change.template';
import { describeSecurityAlert, type SecurityAlertExtra, type SecurityAlertKind } from '../security-alert.template';
import { describeWorkspaceNotice, type WorkspaceNotice } from '../workspace-notice.template';
import { renderLifecycleCampaign } from '../../../modules/subscription-lifecycle/lifecycle-campaign-render';
import { LIFECYCLE_CAMPAIGN_MAP } from '../../../modules/subscription-lifecycle/lifecycle-rules.constants';
import { waitingMail } from '../../../modules/hr-messages/waiting-text';
import { describeInMail, type OwnerAlert } from '../../../modules/hr-owner-alerts/owner-alert-text';
import { renderNoticeEmail } from './notice';
import type { EmailKind } from './layout';

/**
 * Every email the API sends, rendered with sample data. Used by `npm run mail:preview` (writes each one
 * to an HTML file to look at) and by the snapshot tests, so a template change is always seen before it ships.
 */
export type EmailPreview = {
  id: string;
  label: string;
  kind: EmailKind;
  render: () => { subject: string; text: string; html: string };
};

const user = 'Priya Sharma';
const company = 'Example Traders';
const app = 'https://app.softdigitconsulting.com';
const hrPerson = { id: 'hr', name: 'Meena Raj', email: 'meena@example.com' };
const ravi = { id: '1', name: 'Ravi Kumar', code: 'EMP-0012', isNew: false, before: [] };

/** A security alert as SecurityAlertsService sends it, on a fixed date so snapshots stay stable. */
function securityAlert(id: string, label: string, kind: SecurityAlertKind, extra: SecurityAlertExtra = {}): EmailPreview {
  const ctx = {
    ip: '49.37.12.84',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  };
  const at = new Date('2026-12-04T06:00:00Z');
  return { id, label, kind: 'security', render: () => renderNoticeEmail(describeSecurityAlert(kind, user, ctx, extra, app, at)) };
}

/** An account email as AccountEmailsService sends it. */
function accountEmail(id: string, label: string, email: AccountEmail): EmailPreview {
  return { id, label, kind: 'account', render: () => renderNoticeEmail(describeAccountEmail(email, app)) };
}

/** A workspace notice as WorkspaceNoticesService sends it. */
function workspaceNotice(id: string, label: string, notice: WorkspaceNotice): EmailPreview {
  return { id, label, kind: describeWorkspaceNotice(notice, app).kind, render: () => renderNoticeEmail(describeWorkspaceNotice(notice, app)) };
}

/** Changes to staff, pay or bank details as HrOwnerAlertsService emails them to the Owner. */
function ownerAlert(id: string, label: string, alerts: OwnerAlert[]): EmailPreview {
  return { id, label, kind: 'account', render: () => renderNoticeEmail(describeInMail(alerts, { companyName: company, timeZone: 'Asia/Kolkata', origin: app })) };
}

/** A lifecycle campaign as PlatformLifecycleMailService sends it: the same words, rendered with sample data. */
function lifecycleCampaign(id: string, label: string, kind: EmailKind, campaignKey: string, context: Record<string, string | number | undefined> = {}): EmailPreview {
  return {
    id,
    label,
    kind,
    render: () => {
      const campaign = LIFECYCLE_CAMPAIGN_MAP.get(campaignKey);
      if (!campaign) throw new Error(`Unknown lifecycle campaign ${campaignKey}`);
      const { subject, text, html } = renderLifecycleCampaign(campaign, {
        companyName: company,
        ctaUrl: `${app}${campaign.ctaPath ?? '/upgrade'}`,
        unsubscribeUrl: `${app}/upgrade?unsubscribe=1`,
        context,
      });
      return { subject, text, html };
    },
  };
}

/** A workspace template as it goes out when the business never edited it. */
function workspace(templateId: string, defaults: { subject: string; text: string; html: string; context: Record<string, string | number | null | undefined> }) {
  return mergeTemplateContent({ subject: defaults.subject, text: defaults.text, html: defaults.html, context: defaults.context, templateId });
}

export const EMAIL_PREVIEWS: EmailPreview[] = [
  {
    id: 'security-password-reset-code',
    label: 'Password reset code',
    kind: 'security',
    render: () => {
      const c = { userName: user, email: 'priya@example.com', otpCode: '482913', expiresMinutes: 15 };
      return { subject: passwordResetOtpSubject(), text: passwordResetOtpText(c), html: passwordResetOtpHtml(c) };
    },
  },
  {
    id: 'security-password-reset-link',
    label: 'Password reset link',
    kind: 'security',
    render: () => {
      const c = { userName: user, email: 'priya@example.com', resetUrl: `${app}/reset-password?token=sample`, expiresMinutes: 30 };
      return { subject: passwordResetLinkSubject(), text: passwordResetLinkText(c), html: passwordResetLinkHtml(c) };
    },
  },
  {
    id: 'security-signup-code',
    label: 'Sign-up code (phone app)',
    kind: 'security',
    render: () => {
      const c = { userName: user, code: '305174', expiresMinutes: 10 };
      return { subject: signupCodeSubject(), text: signupCodeText(c), html: signupCodeHtml(c) };
    },
  },
  {
    id: 'security-new-phone-code',
    label: 'Sign-in code for a new phone',
    kind: 'security',
    render: () => {
      const c = { userName: user, code: '771240', deviceName: 'Samsung Galaxy A54', expiresMinutes: 10 };
      return { subject: newPhoneCodeSubject(), text: newPhoneCodeText(c), html: newPhoneCodeHtml(c) };
    },
  },
  {
    id: 'security-new-phone-sign-in',
    label: 'New sign-in on a phone',
    kind: 'security',
    render: () => {
      const c = { userName: user, deviceName: 'Samsung Galaxy A54', when: '4 Dec 2026, 4:12 pm IST', via: 'phone' as const };
      return { subject: newPhoneSignInSubject(), text: newPhoneSignInText(c), html: newPhoneSignInHtml(c) };
    },
  },
  {
    id: 'security-step-up-code',
    label: 'Confirm-it\'s-you code',
    kind: 'security',
    render: () => {
      const c = { userName: user, code: '118402', deviceName: 'Samsung Galaxy A54', expiresMinutes: 10 };
      return { subject: stepUpCodeSubject(), text: stepUpCodeText(c), html: stepUpCodeHtml(c) };
    },
  },
  {
    id: 'security-phone-changed',
    label: 'Mobile number changed',
    kind: 'security',
    render: () => {
      const c = { userName: user, kind: 'changed' as const, phoneMasked: '+91 ••••• •9318', deviceName: 'Samsung Galaxy A54', when: '4 Dec 2026, 4:12 pm IST' };
      return { subject: phoneChangeSubject(c), text: phoneChangeText(c), html: phoneChangeHtml(c) };
    },
  },
  {
    id: 'security-phone-shared',
    label: 'Mobile number approved for a second account',
    kind: 'security',
    render: () => {
      const c = { userName: user, kind: 'approved' as const, phoneMasked: '+91 ••••• •9318' };
      return { subject: phoneShareSubject(c), text: phoneShareText(c), html: phoneShareHtml(c) };
    },
  },
  {
    id: 'security-backup-ready',
    label: 'Data backup attached',
    kind: 'security',
    render: () => {
      const c = { companyCode: 'EXAMPLE', fileName: 'example-traders-backup-2026-12-04.json.gz', approxSizeKb: 842 };
      return { subject: backupDeliverySubject(c), text: backupDeliveryText(c), html: backupDeliveryHtml(c) };
    },
  },
  {
    id: 'account-sender-verification',
    label: 'Sender address verification code',
    kind: 'account',
    render: () => {
      const c = { displayName: 'Example Traders Accounts', email: 'accounts@example.com', otpCode: '620981', expiresMinutes: 15, companyName: company };
      return { subject: senderVerificationOtpSubject(company), text: senderVerificationOtpText(c), html: senderVerificationOtpHtml(c) };
    },
  },
  {
    id: 'account-supplier-deletion',
    label: 'Supplier deletion confirmation',
    kind: 'account',
    render: () => {
      const c = {
        supplierName: 'Sri Lakshmi Steels',
        supplierCode: 'SUP-0042',
        requestedByName: user,
        confirmUrl: `${app}/suppliers/confirm-delete?token=sample`,
        rfqCount: 3,
        quotationCount: 2,
        contractCount: 1,
        purchaseOrderCount: 7,
      };
      return { subject: supplierDeletionSubject(c.supplierName), text: supplierDeletionText(c), html: supplierDeletionHtml(c) };
    },
  },
  ...(
    [
      ['first', 'Payment receipt: first paid plan (with invoice)'],
      ['plan_changed', 'Payment receipt: plan changed (with invoice)'],
      ['renewed', 'Payment receipt: renewal (with invoice)'],
    ] as const
  ).map(([variant, label]) => ({
    id: `billing-receipt-${variant.replace('_', '-')}`,
    label,
    kind: 'billing' as const,
    render: () =>
      renderPaymentReceipt({
        variant,
        companyName: company,
        planName: variant === 'plan_changed' ? 'Plus' : 'Pro',
        billingCycle: variant === 'renewed' ? 'Yearly' : 'Monthly',
        amountDisplay: variant === 'renewed' ? '₹14,990.00' : '₹1,499.00',
        paidUntil: variant === 'renewed' ? '4 Dec 2027' : '4 Jan 2027',
        invoiceNumber: 'SDC-2026-0412',
        previousPlan: 'Pro (Monthly)',
        paymentRef: 'pay_Q8x2LmN4rT7vBc',
        billingUrl: `${app}/upgrade`,
      }),
  })),
  {
    id: 'account-lead-acknowledgement',
    label: 'Talk to us: we have your request',
    kind: 'account',
    render: () => renderLeadAcknowledgement({ name: 'Asha', businessName: company, topic: 'a demo' }),
  },
  {
    id: 'billing-plan-ended',
    label: 'Plan ended (lifecycle, always sent)',
    kind: 'billing',
    render: () => {
      const c = {
        title: 'Your plan has ended',
        greeting: `Hi ${company},`,
        paragraphs: [
          'Your SoftdigitIMS plan ended on 3 Dec 2026. Your team can keep working for a few more days; after that the workspace becomes read-only: everyone can still sign in and see everything, but nothing new can be added until you renew.',
          'Your data is kept. Renew any time to carry on where you left off.',
        ],
        cta: { label: 'Renew plan', url: `${app}/upgrade?renew=1` },
        transactional: true,
      };
      return { subject: lifecycleEmailSubject(c.title, company), text: lifecycleEmailText(c), html: lifecycleEmailHtml(c) };
    },
  },
  {
    id: 'billing-trial-ending',
    label: 'Trial ending (lifecycle, always sent)',
    kind: 'billing',
    render: () => {
      const c = {
        title: 'Your trial ends in 3 days',
        greeting: `Hi ${company},`,
        paragraphs: ['Your SoftdigitIMS trial ends on 7 Dec 2026. Choose a plan to keep your data and continue without interruption.'],
        cta: { label: 'Choose a plan', url: `${app}/upgrade` },
        transactional: true,
      };
      return { subject: lifecycleEmailSubject(c.title, company), text: lifecycleEmailText(c), html: lifecycleEmailHtml(c) };
    },
  },
  {
    id: 'billing-trial-welcome',
    label: 'Trial started',
    kind: 'billing',
    render: () => {
      const c = { companyName: company, trialDays: 14, trialEndsAt: '18 Dec 2026', loginUrl: app, upgradeUrl: `${app}/upgrade` };
      return { subject: trialWelcomeSubject(c), text: trialWelcomeText(c), html: trialWelcomeHtml(c) };
    },
  },
  {
    id: 'tips-lifecycle-education',
    label: 'Product tip (lifecycle)',
    kind: 'tips',
    render: () => {
      const c = {
        title: 'Track stock across warehouses',
        greeting: `Hi ${company},`,
        paragraphs: ['Move stock between warehouses with a transfer, and every location stays accurate.'],
        bullets: ['Create a transfer from Inventory', 'Pick the source and destination', 'Receive it at the other end'],
        cta: { label: 'Open Inventory', url: `${app}/inventory` },
        unsubscribeUrl: `${app}/upgrade?unsubscribe=1`,
      };
      return { subject: lifecycleEmailSubject(c.title, company), text: lifecycleEmailText(c), html: lifecycleEmailHtml(c) };
    },
  },
  {
    id: 'workspace-team-invitation',
    label: 'Team invitation',
    kind: 'workspace',
    render: () =>
      workspace(
        'user_invite',
        userInviteDefaults({
          inviteUrl: `${app}/invite/accept?token=sample`,
          companyName: company,
          inviteeEmail: 'karthik@example.com',
          inviteeName: 'Karthik',
          inviterName: user,
          roleName: 'Store Keeper',
          shopName: 'Main Warehouse',
          expiresHours: 72,
        }),
      ),
  },
  {
    id: 'workspace-invoice',
    label: 'Invoice to a customer',
    kind: 'workspace',
    render: () =>
      workspace(
        'invoice_created',
        invoiceCreatedDefaults({
          customerName: 'Kumar Hardware',
          invoiceNumber: 'INV-2026-1187',
          invoiceDate: '04 Dec 2026',
          dueDate: '19 Dec 2026',
          totalAmount: '₹48,260.00',
          companyName: company,
        }),
      ),
  },
  {
    id: 'workspace-purchase-order',
    label: 'Purchase order to a supplier',
    kind: 'workspace',
    render: () =>
      workspace(
        'purchase_order_supplier',
        purchaseOrderDefaults({
          supplierName: 'Sri Lakshmi Steels',
          poNumber: 'PO-2026-0331',
          poDate: '04 Dec 2026',
          shopName: 'Main Warehouse',
          remarks: 'Deliver before 15 Dec, gate 2.',
          totalValue: '₹1,12,400.00',
          companyName: company,
          lines: [
            { code: 'MS-ROD-12', description: 'MS rod 12 mm', quantity: '200', uom: 'kg', unitPrice: '₹62.00', lineValue: '₹12,400.00' },
            { code: 'GI-SHEET-08', description: 'GI sheet 0.8 mm', quantity: '40', uom: 'nos', unitPrice: '₹2,500.00', lineValue: '₹1,00,000.00' },
          ],
        }),
      ),
  },
  {
    id: 'workspace-rfq-invite',
    label: 'Request for quotation to a supplier',
    kind: 'workspace',
    render: () =>
      workspace(
        'rfq_invite',
        rfqInviteDefaults(
          {
            supplierName: 'Sri Lakshmi Steels',
            rfqNumber: 'RFQ-2026-0098',
            rfqTitle: 'Steel for Q1',
            deadline: '12 Dec 2026',
            portalUrl: `${app}/supplier-portal/rfq/sample`,
            accessCode: 'K7Q2-M9P4',
          },
          company,
        ),
      ),
  },
  {
    id: 'workspace-credit-note',
    label: 'Credit note to a customer',
    kind: 'workspace',
    render: () =>
      workspace(
        'credit_note_customer',
        creditNoteDefaults({
          customerName: 'Kumar Hardware',
          creditNoteNumber: 'CN-2026-0041',
          creditDate: '04 Dec 2026',
          amount: '₹4,720.00',
          invoiceNumber: 'INV-2026-0912',
          companyName: company,
        }),
      ),
  },
  {
    id: 'workspace-customer-statement',
    label: 'Statement of account to a customer',
    kind: 'workspace',
    render: () =>
      workspace(
        'customer_statement',
        partyStatementDefaults({
          side: 'customer',
          partyName: 'Kumar Hardware',
          period: '01 Dec 2026 to 10 Dec 2026',
          openingBalance: '₹12,400.00',
          closingBalance: '₹36,800.00',
          companyName: company,
        }),
      ),
  },
  {
    id: 'workspace-supplier-statement',
    label: 'Statement of account to a supplier',
    kind: 'workspace',
    render: () =>
      workspace(
        'supplier_statement',
        partyStatementDefaults({
          side: 'supplier',
          partyName: 'Sri Lakshmi Traders',
          period: '01 Dec 2026 to 10 Dec 2026',
          openingBalance: '₹58,000.00',
          closingBalance: '₹21,500.00',
          companyName: company,
        }),
      ),
  },
  {
    id: 'workspace-sales-quotation',
    label: 'Sales quotation to a customer',
    kind: 'workspace',
    render: () =>
      workspace(
        'sales_quotation_customer',
        salesQuotationDefaults({
          customerName: 'Kumar Hardware',
          quoteNumber: 'QT-2026-0217',
          quoteDate: '04 Dec 2026',
          validUntil: '18 Dec 2026',
          shopName: 'Main Warehouse',
          remarks: 'Prices include GST. Delivery in 5 working days.',
          lines: [
            { code: 'PVC-PIPE-1', description: 'PVC pipe 1 inch', quantity: '100', uom: 'nos', unitPrice: '₹180.00', lineValue: '₹18,000.00' },
            { code: 'BALL-VLV-1', description: 'Ball valve 1 inch', quantity: '40', uom: 'nos', unitPrice: '₹470.00', lineValue: '₹18,800.00' },
          ],
          totalValue: '₹36,800.00',
          companyName: company,
          portalUrl: `${app}/customer-portal/quotation/sample`,
        }),
      ),
  },
  {
    id: 'workspace-return-notice',
    label: 'Goods return notice to a supplier',
    kind: 'workspace',
    render: () =>
      workspace(
        'supplier_return_notice',
        returnNoticeDefaults({
          supplierName: 'Sri Lakshmi Steels',
          returnNumber: 'RET-2026-0019',
          returnDate: '04 Dec 2026',
          grNumber: 'GRN-2026-0450',
          shopName: 'Main Warehouse',
          companyName: company,
          supplierRef: 'INV-SLS-881',
          remarks: 'Two sheets arrived bent.',
          acknowledgementUrl: `${app}/supplier-portal/return/sample`,
          lines: [{ code: 'GI-SHEET-08', description: 'GI sheet 0.8 mm', grnQuantity: '40', returnQuantity: '2', reason: 'Damaged in transit', imageCount: 2 }],
        }),
      ),
  },
  {
    id: 'workspace-payment-received',
    label: 'Payment received, to a customer',
    kind: 'workspace',
    render: () => {
      const c = { customerName: 'Kumar Hardware', invoiceNumber: 'INV-2026-1187', receiptNumber: 'RCPT-2026-0402', amountPaid: '₹20,000.00', balanceDue: '₹28,260.00', paymentType: 'UPI', companyName: company };
      return { subject: paymentReceivedSubject(c), text: paymentReceivedText(c), html: paymentReceivedHtml(c) };
    },
  },
  {
    id: 'workspace-sales-order',
    label: 'Sales order to a customer',
    kind: 'workspace',
    render: () => {
      const c = { customerName: 'Kumar Hardware', soNumber: 'SO-2026-0611', orderDate: '04 Dec 2026', expectedDate: '09 Dec 2026', totalAmount: '₹36,800.00', shopName: 'Main Warehouse', companyName: company };
      return { subject: salesOrderCustomerSubject(c), text: salesOrderCustomerText(c), html: salesOrderCustomerHtml(c) };
    },
  },
  {
    id: 'workspace-payment-reminder',
    label: 'Payment reminder to a customer',
    kind: 'workspace',
    render: () => {
      const c = { customerName: 'Kumar Hardware', invoiceNumber: 'INV-2026-1187', dueDate: '19 Dec 2026', daysUntilDue: '3', balanceDue: '₹28,260.00', companyName: company };
      return { subject: paymentReminderSubject(c), text: paymentReminderText(c), html: paymentReminderHtml(c) };
    },
  },
  {
    id: 'workspace-payment-overdue',
    label: 'Overdue payment reminder to a customer',
    kind: 'workspace',
    render: () => {
      const c = { customerName: 'Kumar Hardware', invoiceNumber: 'INV-2026-1043', dueDate: '26 Nov 2026', daysOverdue: '14', balanceDue: '₹28,260.00', companyName: company };
      return { subject: paymentOverdueSubject(c), text: paymentOverdueText(c), html: paymentOverdueHtml(c) };
    },
  },
  {
    id: 'workspace-statement',
    label: 'Statement of account to a customer',
    kind: 'workspace',
    render: () =>
      statementEmail({ customerName: 'Kumar Hardware', periodFrom: '2026-11-01', periodTo: '2026-11-30', closingBalance: '₹28,260.00', inFavourOfCustomer: false, companyName: company }),
  },
  {
    id: 'workspace-payment-request',
    label: 'Payment request to a customer',
    kind: 'workspace',
    render: () =>
      paymentRequestEmail({ customerName: 'Kumar Hardware', invoiceNumber: 'INV-2026-1187', amount: '₹28,260.00', dueDate: '2026-12-19', message: 'You can pay by UPI to exampletraders@upi.', companyName: company }),
  },
  {
    id: 'workspace-dunning',
    label: 'Overdue payment notice (workflow)',
    kind: 'workspace',
    render: () =>
      dunningEmail({ subjectPrefix: 'Payment reminder', leadLine: 'We hope you are well. This is a gentle reminder about an open invoice.', invoiceNumber: 'INV-2026-1101', balanceDue: '₹12,400', companyName: company }),
  },
  {
    id: 'workspace-supplier-bill',
    label: 'Bill recorded, to a supplier',
    kind: 'workspace',
    render: () => {
      const c = { supplierName: 'Sri Lakshmi Steels', billNumber: 'SLS-881', billDate: '02 Dec 2026', dueDate: '01 Jan 2027', totalAmount: '₹1,12,400.00', poNumber: 'PO-2026-0331', companyName: company };
      return { subject: supplierBillIssuedSubject(c), text: supplierBillIssuedText(c), html: supplierBillIssuedHtml(c) };
    },
  },
  {
    id: 'workspace-supplier-payment',
    label: 'Payment sent, to a supplier',
    kind: 'workspace',
    render: () => {
      const c = { supplierName: 'Sri Lakshmi Steels', billNumber: 'SLS-881', paymentNumber: 'PAY-2026-0077', amountPaid: '₹50,000.00', balanceDue: '₹62,400.00', paymentType: 'NEFT', companyName: company };
      return { subject: supplierPaymentRecordedSubject(c), text: supplierPaymentRecordedText(c), html: supplierPaymentRecordedHtml(c) };
    },
  },
  {
    id: 'workspace-goods-receipt',
    label: 'Goods received, to a supplier',
    kind: 'workspace',
    render: () => {
      const c = { supplierName: 'Sri Lakshmi Steels', grNumber: 'GRN-2026-0450', grDate: '03 Dec 2026', shopName: 'Main Warehouse', totalAmount: '₹1,12,400.00', poNumber: 'PO-2026-0331', companyName: company };
      return { subject: goodsReceiptSupplierSubject(c), text: goodsReceiptSupplierText(c), html: goodsReceiptSupplierHtml(c) };
    },
  },
  {
    id: 'workspace-sender-test',
    label: 'Test email from a business sender',
    kind: 'workspace',
    render: () => senderTestEmail({ senderEmail: 'example-traders@mail.softdigitconsulting.com', sentAt: '2026-12-04T06:00:00.000Z', companyName: company }),
  },
  {
    id: 'account-internal-alert',
    label: 'Alert for the business team (low stock)',
    kind: 'account',
    render: () => {
      const c = { title: 'Low stock: MS rod 12 mm', message: 'MS rod 12 mm is at 40 kg in Main Warehouse, below its reorder level of 100 kg.', companyName: company };
      return { subject: internalAlertSubject(c), text: internalAlertText(c), html: internalAlertHtml(c) };
    },
  },
  {
    id: 'security-po-cancel-code',
    label: 'Code to cancel a purchase order',
    kind: 'security',
    render: () =>
      renderNoticeEmail({
        kind: 'security',
        subject: 'Code to cancel purchase order PO-2026-0331 – SoftdigitIMS',
        title: 'Confirm cancelling a purchase order',
        subtitle: 'PO-2026-0331',
        greetingName: user,
        paragraphs: ['Use this code to cancel purchase order PO-2026-0331.'],
        code: { value: '640218', expiresMinutes: 10 },
        details: [['Reason given', 'Supplier cannot deliver this month']],
        callout: { text: 'If you did not ask to cancel this order, do not use the code and tell your administrator.', tone: 'warning' },
      }),
  },
  {
    id: 'security-whatsapp-linked',
    label: 'WhatsApp number linked',
    kind: 'security',
    render: () =>
      renderNoticeEmail({
        kind: 'security',
        subject: 'A WhatsApp number was linked to your account – SoftdigitIMS',
        title: 'WhatsApp number linked',
        greetingName: user,
        salutation: 'Hi',
        paragraphs: ['A WhatsApp number was linked to your account and can now use the AI assistant.'],
        details: [
          ['Phone', '+91 ••••• •9318'],
          ['Time', '04 Dec 2026, 11:30 am IST'],
        ],
        callout: { text: "If this wasn't you, remove the number straight away in Settings › WhatsApp AI and change your password.", tone: 'warning' },
      }),
  },
  securityAlert('security-alert-password-changed', 'Alert: password changed', 'password_changed'),
  securityAlert('security-alert-password-reset', 'Alert: password reset', 'password_reset'),
  securityAlert('security-alert-new-sign-in', 'Alert: new sign-in', 'new_sign_in', { method: 'password' }),
  securityAlert('security-alert-account-locked', 'Alert: sign-in locked', 'account_locked', { lockedUntil: new Date('2026-12-04T06:15:00Z') }),
  securityAlert('security-alert-sessions-revoked', 'Alert: signed out on other devices', 'sessions_revoked'),
  securityAlert('security-alert-token-reuse', 'Alert: signed out everywhere (old sign-in reused)', 'token_reuse'),
  securityAlert('security-alert-mfa-enabled', 'Alert: two-step sign-in on', 'mfa_enabled'),
  securityAlert('security-alert-mfa-disabled', 'Alert: two-step sign-in off', 'mfa_disabled'),
  securityAlert('security-alert-mfa-method-changed', 'Alert: two-step method changed', 'mfa_method_changed', { change: 'An authenticator app was added as another way to confirm sign-ins' }),
  securityAlert('security-alert-backup-codes', 'Alert: new backup codes', 'backup_codes_regenerated'),
  securityAlert('security-alert-backup-code-used', 'Alert: backup code used', 'backup_code_used', { backupCodesLeft: 7 }),
  securityAlert('security-alert-google-linked', 'Alert: Google sign-in added', 'google_linked'),
  securityAlert('security-alert-api-key', 'Alert: new API key', 'api_key_created', { apiKeyName: 'Tally sync' }),
  securityAlert('security-alert-account-unlocked', 'Alert: sign-in unlocked by support', 'account_unlocked'),
  securityAlert('security-alert-mfa-reset', 'Alert: two-step sign-in reset by support', 'mfa_reset'),
  securityAlert('security-alert-signed-out-by-support', 'Alert: signed out everywhere by support', 'signed_out_by_support'),
  securityAlert('security-alert-email-changed-old', 'Alert: sign-in email changed (to the old address)', 'email_changed', {
    oldEmail: 'priya@example.com',
    newEmail: 'priya.sharma@example.com',
    to: 'priya@example.com',
  }),
  securityAlert('security-alert-email-changed-new', 'Alert: sign-in email changed (to the new address)', 'email_changed', {
    oldEmail: 'priya@example.com',
    newEmail: 'priya.sharma@example.com',
    to: 'priya.sharma@example.com',
  }),
  {
    id: 'security-email-change-code',
    label: 'Code to change the sign-in email (to the current address)',
    kind: 'security',
    render: () => renderNoticeEmail(emailChangeCodeEmail({ name: user, code: '730561', newEmail: 'priya.sharma@example.com', expiresMinutes: 15 })),
  },
  {
    id: 'security-email-change-link',
    label: 'Confirm the new sign-in email (to the new address)',
    kind: 'security',
    render: () =>
      renderNoticeEmail(emailChangeLinkEmail({ name: user, url: `${app}/confirm-email-change?token=sample-token`, oldEmail: 'priya@example.com', expiresMinutes: 60 })),
  },
  accountEmail('account-welcome-google', 'Welcome (signed up with Google)', { type: 'welcome', name: user, method: 'google' }),
  accountEmail('account-welcome-phone', 'Welcome (signed up in the phone app)', { type: 'welcome', name: user, method: 'phone' }),
  accountEmail('account-joined-workspace', 'Joined a workspace (from an invitation)', {
    type: 'joined_workspace',
    name: 'Arun Kumar',
    companyName: company,
    roleName: 'INVENTORY_MANAGER',
    inviterName: user,
    newAccount: true,
  }),
  accountEmail('account-created-by-admin', 'Account created by an administrator', {
    type: 'account_created_by_admin',
    name: 'Arun Kumar',
    email: 'arun@example.com',
    companyName: company,
    adminName: user,
    roleName: 'SALES',
  }),
  accountEmail('account-invitation-accepted', 'Invitation accepted (to the inviter)', {
    type: 'invitation_accepted',
    name: user,
    memberName: 'Arun Kumar',
    memberEmail: 'arun@example.com',
    companyName: company,
    roleName: 'INVENTORY_MANAGER',
  }),
  accountEmail('account-role-changed', 'Role changed', {
    type: 'role_changed',
    name: 'Arun Kumar',
    companyName: company,
    oldRole: 'SALES',
    newRole: 'INVENTORY_MANAGER',
    changedBy: user,
  }),
  accountEmail('account-access-paused', 'Access to a workspace paused', { type: 'access_paused', name: 'Arun Kumar', companyName: company, changedBy: user }),
  accountEmail('account-access-restored', 'Access to a workspace restored', { type: 'access_restored', name: 'Arun Kumar', companyName: company, changedBy: user }),
  accountEmail('account-removed', 'Removed from a workspace', { type: 'removed_from_workspace', name: 'Arun Kumar', companyName: company, changedBy: user }),
  workspaceNotice('workspace-mail-paused', 'Workspace address paused (to owners and admins)', {
    type: 'mail_paused',
    companyName: company,
    address: 'example-traders@mail.softdigitconsulting.com',
    reason: 'too many emails went to addresses that do not exist (9 of 40 in the last 7 days)',
  }),
  workspaceNotice('workspace-mail-resumed', 'Workspace address resumed (to owners and admins)', {
    type: 'mail_resumed',
    companyName: company,
    address: 'example-traders@mail.softdigitconsulting.com',
  }),
  workspaceNotice('workspace-support-requested', 'Support access requested (to owners and admins)', {
    type: 'support_requested',
    companyName: company,
    operatorName: 'Karthik (Softdigit support)',
    purpose: 'Check stock figures',
    justification: 'The customer reported that the stock report shows a negative balance for two products.',
    startsAt: '4 Dec 2026, 3:00 pm IST',
    expiresAt: '4 Dec 2026, 5:00 pm IST',
  }),
  workspaceNotice('workspace-support-approved', 'Support access approved (to owners and admins)', {
    type: 'support_approved',
    companyName: company,
    operatorName: 'Karthik (Softdigit support)',
    approvedBy: user,
    startsAt: '4 Dec 2026, 3:00 pm IST',
    expiresAt: '4 Dec 2026, 5:00 pm IST',
  }),
  workspaceNotice('workspace-support-ended', 'Support access ended (to owners and admins)', {
    type: 'support_ended',
    companyName: company,
    operatorName: 'Karthik (Softdigit support)',
    endedBy: user,
    byWorkspace: true,
  }),
  workspaceNotice('workspace-smtp-changed', 'Sender mail server changed (to owners and admins)', {
    type: 'smtp_sender_changed',
    companyName: company,
    senderEmail: 'accounts@example.com',
    host: 'smtp.zoho.in',
    changedBy: `${user} (priya@example.com)`,
    at: '4 Dec 2026, 3:30 pm IST',
  }),
  lifecycleCampaign('billing-renewal-monthly-3', 'Monthly plan ends in 3 days (lifecycle, always sent)', 'billing', 'renewal_monthly_3', { endsOn: '7 Dec 2026' }),
  lifecycleCampaign('billing-pricing-notice', 'New plans and prices: notice to paying workspaces (sent once)', 'billing', 'platform_pricing_notice', { planName: 'Pro', endsOn: '7 March 2027', effectiveOn: '10 January 2027', newPrice: '₹30,000', renewalPrice: '₹15,000' }),
  lifecycleCampaign('billing-data-deletion-1', 'Data deleted in about a month (11 months after the plan ended)', 'billing', 'data_deletion_warning_1', { endsOn: '7 January 2026' }),
  lifecycleCampaign('billing-data-deletion-2', 'Data deleted in about two weeks (last reminder)', 'billing', 'data_deletion_warning_2', { endsOn: '7 January 2026' }),
  lifecycleCampaign('billing-renewal-yearly-0', 'Yearly plan ends today (lifecycle, always sent)', 'billing', 'renewal_yearly_0', { endsOn: '7 Dec 2026' }),
  lifecycleCampaign('billing-payment-failed-first', 'Payment failed, first attempt (always sent)', 'billing', 'dunning_1d'),
  lifecycleCampaign('billing-payment-failed-suspended', 'Payment failed, workspace suspended (always sent)', 'billing', 'dunning_7d'),
  lifecycleCampaign('billing-payment-followup-3d', 'Payment still pending, 3 days later (always sent)', 'billing', 'payment_followup_3d', { failedOn: '4 Dec 2026' }),
  lifecycleCampaign('billing-trial-expired', 'Trial ended (lifecycle, always sent)', 'billing', 'trial_expired_day_0'),
  lifecycleCampaign('tips-paid-day-1', 'Day-1 tips for a new paid workspace', 'tips', 'paid_day_1'),
  lifecycleCampaign('tips-paid-monthly-update', 'Monthly update for paid workspaces', 'tips', 'paid_monthly_update'),
  workspaceNotice('workspace-suspended', 'Workspace suspended by Softdigit (to owners, admins and billing contact)', {
    type: 'account_suspended',
    companyName: company,
    at: '4 Dec 2026, 3:30 pm IST',
  }),
  workspaceNotice('workspace-reactivated', 'Workspace reactivated by Softdigit (to owners, admins and billing contact)', {
    type: 'account_reactivated',
    companyName: company,
  }),
  workspaceNotice('workspace-plan-changed', 'Plan changed by Softdigit (to owners, admins and billing contact)', {
    type: 'plan_changed',
    companyName: company,
    planName: 'Pro',
    billingCycle: 'Yearly',
    until: '4 Dec 2027',
    complimentary: true,
  }),
  workspaceNotice('workspace-trial-extended', 'Trial extended by Softdigit (to owners, admins and billing contact)', {
    type: 'trial_extended',
    companyName: company,
    days: 7,
    trialEndsOn: '18 Dec 2026',
  }),
  workspaceNotice('workspace-enterprise-terms-changed', 'Enterprise terms changed by Softdigit (to owners, admins and billing contact)', {
    type: 'enterprise_terms_changed',
    companyName: company,
    removed: false,
    terms: [['Shown as', 'Enterprise'], ['Users', '40'], ['Plants', '6'], ['Products', 'As the plan'], ['Integrations', '5'], ['Agreed yearly price', 'INR 1,20,000 + GST']],
  }),
  workspaceNotice('workspace-paid-period-changed', 'Paid period ended or shortened by Softdigit (to owners, admins and billing contact)', {
    type: 'paid_period_changed',
    companyName: company,
    endsOn: '31 Dec 2026',
    endedNow: false,
  }),
  workspaceNotice('workspace-backup-failed', 'Backup failed (to owners and admins)', {
    type: 'backup_failed',
    companyName: company,
    scheduled: true,
    at: '4 Dec 2026, 2:00 am IST',
  }),
  ownerAlert('hr-bank-details-changed', 'Bank details of staff changed (to the owner)', [
    { kind: 'BANK', at: new Date('2026-12-04T10:00:00Z'), actor: hrPerson, employee: ravi, component: null },
  ]),
  ownerAlert('hr-pay-changed', 'Pay of staff changed (to the owner, once a day)', [
    { kind: 'PAY', at: new Date('2026-12-04T08:00:00Z'), actor: hrPerson, employee: ravi, component: 'BASIC' },
    { kind: 'PAY', at: new Date('2026-12-04T08:05:00Z'), actor: hrPerson, employee: ravi, component: 'HRA' },
    { kind: 'PAY', at: new Date('2026-12-04T09:00:00Z'), actor: hrPerson, employee: { id: '2', name: 'Anitha Devi', code: 'EMP-0031', isNew: true, before: ['Anita'] }, component: null },
    { kind: 'PAY', at: new Date('2026-12-04T10:00:00Z'), actor: hrPerson, employee: null, component: 'TRAVEL' },
  ]),
  ownerAlert('hr-staff-changed', 'Staff added or leaving (to the owner, once a day)', [
    { kind: 'STAFF', at: new Date('2026-12-04T08:00:00Z'), actor: hrPerson, employee: ravi, component: null, steps: ['LEAVES'] },
    { kind: 'STAFF', at: new Date('2026-12-04T09:00:00Z'), actor: hrPerson, employee: { id: '2', name: 'Anitha Devi', code: 'EMP-0031', isNew: true, before: [] }, component: null, steps: ['ADDED'] },
  ]),
  {
    id: 'hr-waiting',
    label: 'What waits in HR (once a day, to HR and the owner)',
    kind: 'account',
    render: () => renderNoticeEmail(waitingMail({ CORRECTION: 2, CHECK_IN: 1, CHECK_OUT: 0, DAY: 4, EXTRA_TIME: 3, HOLIDAY_WORK: 0, LEAVE: 0, PERMISSION: 0, AFTER_LOCK: 0, NEW_PHONE: 1, NOTICE: 0 }, { companyName: company, origin: app, forOwner: false, asksNow: false })),
  },
  {
    id: 'internal-platform-alert',
    label: 'Platform alert to the SoftdigitIMS team',
    kind: 'internal',
    render: () =>
      renderNoticeEmail({
        kind: 'internal',
        subject: 'Workspace sending paused: example-traders',
        title: 'Workspace sending paused: example-traders',
        note: 'Bounce rate 6.2% over the last 48 messages. Sending from example-traders@mail.softdigitconsulting.com is paused.',
      }),
  },
];
