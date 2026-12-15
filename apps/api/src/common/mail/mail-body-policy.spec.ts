import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, sep } from 'path';
import { EMAIL_TEMPLATE_IDS } from '../../modules/email-notifications/email-notifications.constants';
import { MAIL_BODY_POLICY, MAIL_BODY_POLICY_PREFIXES, isKnownMailTemplate, mailBodyPolicy, mayShowBodyToOperators, mayStoreSystemBody } from './mail-body-policy';

const SRC = join(__dirname, '..', '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : sourceFiles(path);
    return name.endsWith('.ts') && !name.endsWith('.spec.ts') && !name.endsWith('.d.ts') && !name.endsWith('.testing.ts') ? [path] : [];
  });
}

const files = sourceFiles(SRC).map((path) => ({ rel: relative(SRC, path).split(sep).join('/'), text: readFileSync(path, 'utf8') }));

/**
 * A template id that only keys the delivery log (email_delivery_log: "this alert was already mailed today") and is never
 * a row of either mail log: `emailDedupe: { templateId }` on a platform notification and `logDelivery({ templateId })`.
 * That mail is logged under its own template (operator_alert, subscription_receipt).
 */
function deliveryLogKeyOnly(text: string, index: number): boolean {
  return /(?:emailDedupe\s*:\s*\{|logDelivery\(\s*\{)[^}]*$/.test(text.slice(Math.max(0, index - 200), index));
}

describe('mail body policy', () => {
  it('lists every template id the code writes to a mail log', () => {
    const literal = files.flatMap(({ rel, text }) =>
      [...text.matchAll(/\btemplate(?:Id)?:\s*['"]([a-z0-9_]+)['"]/g)]
        .filter((m) => !deliveryLogKeyOnly(text, m.index ?? 0))
        .map((m) => ({ rel, id: m[1] })),
    );
    // Sanity: the scan finds the document templates, the statements and the platform mail.
    expect(literal.length).toBeGreaterThan(30);
    expect(literal.map((l) => l.id)).toEqual(expect.arrayContaining(['invoice_created', 'customer_statement', 'password_reset_otp', 'user_invite', 'dunning']));
    const missing = literal.filter(({ id }) => !isKnownMailTemplate(id));
    expect(missing).toEqual([]);
  });

  it('skips only delivery-log keys, not mail templates', () => {
    const dedupe = "emailDedupe: { templateId: 'platform_ops_alert', entityType: 'x' }";
    expect(deliveryLogKeyOnly(dedupe, dedupe.indexOf('templateId'))).toBe(true);
    const logged = "await this.emailNotifications.logDelivery({\n      templateId: 'platform_payment_receipt',";
    expect(deliveryLogKeyOnly(logged, logged.indexOf('templateId'))).toBe(true);
    const outbox = "await this.businessMail.deliver({ companyId, entityType: 'statement', templateId: 'customer_statement' })";
    expect(deliveryLogKeyOnly(outbox, outbox.indexOf('templateId'))).toBe(false);
  });

  it('lists every template id built at run time by its prefix', () => {
    const built = files.flatMap(({ rel, text }) =>
      text
        .split('\n')
        .filter((line) => /\btemplate(?:Id|Key)\b/.test(line))
        .flatMap((line) => [...line.matchAll(/`([a-z0-9_]+_)\$\{/g)].map((m) => ({ rel, prefix: m[1] }))),
    );
    expect(built.map((b) => b.prefix).sort()).toEqual(expect.arrayContaining(['internal_alert_', 'payment_overdue_', 'payment_reminder_']));
    const missing = built.filter(({ prefix }) => !Object.prototype.hasOwnProperty.call(MAIL_BODY_POLICY_PREFIXES, prefix));
    expect(missing).toEqual([]);
  });

  it('lists every workspace email template a workspace can configure', () => {
    expect(EMAIL_TEMPLATE_IDS.filter((id) => !isKnownMailTemplate(id))).toEqual([]);
  });

  it('keeps no text for a template it does not know, or for none', () => {
    expect(mailBodyPolicy('something_new')).toBe('never');
    expect(mailBodyPolicy(null)).toBe('never');
    expect(mayStoreSystemBody('something_new', false)).toBe(false);
    expect(mayShowBodyToOperators(undefined)).toBe(false);
  });

  it('never keeps the text of codes, links or invitations', () => {
    for (const id of ['password_reset_otp', 'password_reset_link', 'email_change_code', 'phone_sign_in_code', 'security_alert', 'backup_delivery', 'user_invite'] as const) {
      expect(MAIL_BODY_POLICY[id]).toBe('never');
      expect(mayStoreSystemBody(id, false)).toBe(false);
    }
  });

  it('keeps notices, receipts, lifecycle mail and dunning', () => {
    for (const id of ['account_notice', 'workspace_notice', 'subscription_receipt', 'lifecycle_campaign', 'operator_alert', 'dunning'] as const) {
      expect(mayStoreSystemBody(id, false)).toBe(true);
      expect(mayShowBodyToOperators(id)).toBe(true);
    }
  });

  it('lets a sensitive mail keep no text whatever its template says', () => {
    expect(mayStoreSystemBody('account_notice', true)).toBe(false);
    expect(mayShowBodyToOperators('account_notice', true)).toBe(false);
  });

  it('never shows an operator the text of a mail that holds a live portal token', () => {
    for (const id of ['rfq_invite', 'supplier_portal_link', 'sales_quotation_customer']) {
      expect(mailBodyPolicy(id)).toBe('workspace-only');
      expect(mayShowBodyToOperators(id)).toBe(false);
      // Nor is it copied into the system log, which no workspace page reads.
      expect(mayStoreSystemBody(id, false)).toBe(false);
    }
  });

  it('matches run-time template ids by prefix', () => {
    expect(mailBodyPolicy('payment_reminder_3')).toBe('store');
    expect(mailBodyPolicy('payment_overdue_7')).toBe('store');
    expect(mailBodyPolicy('internal_alert_lowStock')).toBe('store');
    expect(isKnownMailTemplate('payment_reminder_3')).toBe(true);
  });

  it('does not treat inherited object keys as templates', () => {
    expect(isKnownMailTemplate('toString')).toBe(false);
    expect(mailBodyPolicy('constructor')).toBe('never');
  });
});
