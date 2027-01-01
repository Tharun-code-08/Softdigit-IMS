/**
 * Whether the text of an email may be kept in a mail log, and whether the Control Center may show it.
 *
 *  - `never`: the text is never stored. Codes, links that sign someone in or change something, security alerts,
 *    backups, and team invitations (the link in an invitation accepts it).
 *  - `store`: the text is stored and an operator may read it in the Control Center, with every link target removed.
 *  - `workspace-only`: the text is stored because the workspace's own Email Activity and retry need it, but it holds
 *    a live portal token or access link, so the Control Center never returns it.
 *
 * One map for both logs: `system_email_messages.template` and `document_email_outbox.template_id`. A template that is
 * not listed is treated as `never`, so a new mail keeps no text until someone decides it may. mail-body-policy.spec.ts
 * fails when code uses a template id that is not listed here.
 */
export type MailBodyPolicy = 'never' | 'store' | 'workspace-only';

export const MAIL_BODY_POLICY = {
  // Platform mail (sendPlatformMail): codes, links and alerts.
  password_reset_otp: 'never',
  password_reset_link: 'never',
  supplier_deletion_confirm: 'never',
  sender_verification_code: 'never',
  email_change_code: 'never',
  email_change_link: 'never',
  phone_change_code: 'never',
  account_deletion_link: 'never',
  account_deletion_notice: 'never',
  phone_share_request: 'never',
  phone_sign_in_code: 'never',
  phone_sign_in_notice: 'never',
  signup_code: 'never',
  step_up_code: 'never',
  platform_step_up_code: 'never', // the Control Center's own confirmation code for a platform admin
  po_cancel_code: 'never',
  security_alert: 'never',
  whatsapp_link_notice: 'never',
  hr_owner_alert: 'never', // who changed the pay or bank details of whom
  hr_waiting: 'never', // what waits for HR and the Owner
  payslip: 'never', // the payslip of a person, as a file
  backup_delivery: 'never',
  email_preview: 'never',
  // Platform mail: notices, receipts, lifecycle and alerts.
  account_notice: 'store',
  workspace_notice: 'store',
  lifecycle_campaign: 'store',
  subscription_receipt: 'store',
  operator_alert: 'store',
  ops_page: 'store', // a critical alert paged to the on-call list; its one link only opens the Control Center
  sales_lead_ack: 'store',

  // A workspace's mail from the platform address with no outbox row ("<Shop> via SoftdigitIMS").
  user_invite: 'never',
  dunning: 'store',

  // Workspace mail in the outbox (document_email_outbox.template_id).
  rfq_invite: 'workspace-only',
  supplier_portal_link: 'workspace-only',
  sales_quotation_customer: 'workspace-only',
  purchase_order_supplier: 'store',
  supplier_return_notice: 'store',
  invoice_created: 'store',
  payment_received: 'store',
  payment_reminder: 'store',
  payment_overdue_reminder: 'store',
  payment_request: 'store',
  sales_order_customer: 'store',
  supplier_bill_issued: 'store',
  supplier_payment_recorded: 'store',
  goods_receipt_supplier: 'store',
  goods_receipt_posted: 'store',
  credit_note_customer: 'store',
  customer_statement: 'store',
  supplier_statement: 'store',
  crm_report: 'store',
  internal_invoice_overdue: 'store',
} as const satisfies Record<string, MailBodyPolicy>;

/** Template ids built at run time ("payment_reminder_3", "internal_alert_lowStock"), by the part before the variable. */
export const MAIL_BODY_POLICY_PREFIXES = {
  payment_reminder_: 'store',
  payment_overdue_: 'store',
  internal_alert_: 'store',
} as const satisfies Record<string, MailBodyPolicy>;

export type MailTemplateId = keyof typeof MAIL_BODY_POLICY;

function own<T extends object>(map: T, key: string): key is Extract<keyof T, string> {
  return Object.prototype.hasOwnProperty.call(map, key);
}

/** True when the template id is listed (exactly or by its prefix). */
export function isKnownMailTemplate(template: string | null | undefined): boolean {
  if (!template) return false;
  return own(MAIL_BODY_POLICY, template) || Object.keys(MAIL_BODY_POLICY_PREFIXES).some((prefix) => template.startsWith(prefix));
}

/** The policy for a template id; an unknown or missing id keeps no text. */
export function mailBodyPolicy(template: string | null | undefined): MailBodyPolicy {
  if (!template) return 'never';
  if (own(MAIL_BODY_POLICY, template)) return MAIL_BODY_POLICY[template];
  for (const [prefix, policy] of Object.entries(MAIL_BODY_POLICY_PREFIXES)) {
    if (template.startsWith(prefix)) return policy;
  }
  return 'never';
}

/**
 * Whether a system mail log row may keep the text: never for sensitive mail, whatever its template says, and never for
 * a live token (no workspace page reads the system log, so nothing there needs it).
 */
export function mayStoreSystemBody(template: string | null | undefined, sensitive: boolean): boolean {
  return !sensitive && mailBodyPolicy(template) === 'store';
}

/** Whether the Control Center may show a stored text: only `store`, never a live token. */
export function mayShowBodyToOperators(template: string | null | undefined, sensitive = false): boolean {
  return !sensitive && mailBodyPolicy(template) === 'store';
}
