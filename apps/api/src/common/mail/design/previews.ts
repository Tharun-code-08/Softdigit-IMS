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
  signupCodeHtml,
  signupCodeSubject,
  signupCodeText,
  stepUpCodeHtml,
  stepUpCodeSubject,
  stepUpCodeText,
} from '../phone-sign-in.template';
import { lifecycleEmailHtml, lifecycleEmailSubject, lifecycleEmailText } from '../platform/lifecycle-email.template';
import { subscriptionWelcomeHtml, subscriptionWelcomeSubject, subscriptionWelcomeText } from '../platform/subscription-welcome.template';
import { trialWelcomeHtml, trialWelcomeSubject, trialWelcomeText } from '../platform/trial-welcome.template';
import { senderVerificationOtpHtml, senderVerificationOtpSubject, senderVerificationOtpText } from '../sender-verification-otp.template';
import { supplierDeletionHtml, supplierDeletionSubject, supplierDeletionText } from '../supplier-deletion.template';
import {
  invoiceCreatedDefaults,
  purchaseOrderDefaults,
  returnNoticeDefaults,
  rfqInviteDefaults,
  salesQuotationDefaults,
  userInviteDefaults,
} from '../../../modules/email-notifications/email-notifications.outbound';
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
const company = 'Ramraj Traders';
const app = 'https://app.softdigitconsulting.com';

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
    id: 'security-backup-ready',
    label: 'Data backup attached',
    kind: 'security',
    render: () => {
      const c = { companyCode: 'RAMRAJ', fileName: 'ramraj-backup-2026-12-04.json.gz', approxSizeKb: 842 };
      return { subject: backupDeliverySubject(c), text: backupDeliveryText(c), html: backupDeliveryHtml(c) };
    },
  },
  {
    id: 'account-sender-verification',
    label: 'Sender address verification code',
    kind: 'account',
    render: () => {
      const c = { displayName: 'Ramraj Accounts', email: 'accounts@ramraj.example', otpCode: '620981', expiresMinutes: 15, companyName: company };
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
  {
    id: 'billing-subscription-welcome',
    label: 'Subscription started (with invoice)',
    kind: 'billing',
    render: () => {
      const c = { companyName: company, planName: 'Pro', billingCycle: 'Monthly', amountDisplay: '₹1,499.00', loginUrl: app, invoiceNumber: 'SDC-2026-0412' };
      return { subject: subscriptionWelcomeSubject(c), text: subscriptionWelcomeText(c), html: subscriptionWelcomeHtml(c) };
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
    id: 'tips-trial-welcome',
    label: 'Trial started',
    kind: 'tips',
    render: () => {
      const c = { companyName: company, trialDays: 14, trialEndsAt: '18 Dec 2026', loginUrl: app, upgradeUrl: `${app}/upgrade`, unsubscribeUrl: `${app}/upgrade?unsubscribe=1` };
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
          remarks: null,
          lines: [],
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
];
