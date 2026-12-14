/**
 * What every email is, and whether the Control Center may keep or show its text.
 *
 *  - `keep`   stored in the log and shown to a platform admin (links are stripped on display).
 *  - `never`  not stored: codes, reset links, invitations, security notices.
 *  - `hidden` stored in the workspace's own email log (its Email Activity and retry need it) but never
 *             shown in the Control Center, because the text holds a live portal link or access code.
 *
 * A template that is not listed is treated as `never`.
 */
export type MailType =
  | 'code'
  | 'security'
  | 'account'
  | 'invitation'
  | 'receipt'
  | 'notice'
  | 'alert'
  | 'reminder'
  | 'document'
  | 'lifecycle'
  | 'other';

export type MailBody = 'keep' | 'never' | 'hidden';

export type MailPolicy = { type: MailType; body: MailBody };

const keep = (type: MailType): MailPolicy => ({ type, body: 'keep' });
const never = (type: MailType): MailPolicy => ({ type, body: 'never' });
const hidden = (type: MailType): MailPolicy => ({ type, body: 'hidden' });

export const MAIL_TEMPLATES = {
  // The platform's own mail.
  password_reset_code: never('code'),
  password_reset_link: never('security'),
  signup_code: never('code'),
  sign_in_code: never('code'),
  step_up_code: never('code'),
  sender_verification_code: never('code'),
  po_cancel_code: never('code'),
  supplier_deletion_confirm: never('security'),
  assistant_link: never('security'),
  email_change: never('security'),
  phone_change: never('security'),
  phone_share: never('security'),
  new_sign_in_number: never('security'),
  security_alert: never('security'),
  backup_delivery: never('security'),
  email_preview: never('other'),
  account_notice: keep('account'),
  workspace_notice: keep('notice'),
  operator_alert: keep('alert'),
  lifecycle: keep('lifecycle'),
  payment_receipt: keep('receipt'),
  // Workspace mail.
  user_invite: never('invitation'),
  dunning_reminder: keep('reminder'),
  rfq_invite: hidden('document'),
  supplier_portal_link: hidden('document'),
  sales_quotation_customer: hidden('document'),
  purchase_order_supplier: keep('document'),
  supplier_return_notice: keep('document'),
  invoice_created: keep('document'),
  payment_received: keep('document'),
  sales_order_customer: keep('document'),
  supplier_bill_issued: keep('document'),
  supplier_payment_recorded: keep('document'),
  goods_receipt_supplier: keep('document'),
  goods_receipt_posted: keep('notice'),
  credit_note_customer: keep('document'),
  customer_statement: keep('document'),
  supplier_statement: keep('document'),
  payment_request: keep('reminder'),
  payment_reminder: keep('reminder'),
  payment_overdue_reminder: keep('reminder'),
  internal_invoice_overdue: keep('alert'),
  ai_budget_alert: keep('alert'),
} satisfies Record<string, MailPolicy>;

export type MailTemplate = keyof typeof MAIL_TEMPLATES;

const UNKNOWN: MailPolicy = never('other');
const INTERNAL_ALERT: MailPolicy = keep('alert');

export function mailPolicy(template: string | null | undefined): MailPolicy {
  if (!template) return UNKNOWN;
  if (template.startsWith('internal_alert_')) return INTERNAL_ALERT;
  return (MAIL_TEMPLATES as Record<string, MailPolicy>)[template] ?? UNKNOWN;
}

/** The template ids of one type, for filtering a log by type. `internal_alert_…` is matched by prefix. */
export function templatesOfType(type: MailType): string[] {
  return Object.entries(MAIL_TEMPLATES)
    .filter(([, policy]) => policy.type === type)
    .map(([id]) => id);
}

export const MAIL_TYPES: MailType[] = ['code', 'security', 'account', 'invitation', 'receipt', 'notice', 'alert', 'reminder', 'document', 'lifecycle', 'other'];
