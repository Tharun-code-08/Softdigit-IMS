import { textTemplateIssues, type TemplateIssue } from '@/common/workflow-engine/plugins/payload-template';
import { isMailAddress } from './smtp-client';

/**
 * What an smtp.send step may say (#195), checked the same way when a workflow is saved, when a
 * stored one is checked against a release, and when the step runs.
 */
export const MAIL_LIMITS = { recipients: 10, subject: 200, text: 6000 } as const;

export type MailParamIssue = { code: 'BAD_MAIL' | TemplateIssue['code']; message: string };

/**
 * The addresses `to` names, separated by commas: one to ten of them, each a plain address. Null
 * when it is anything else. Placeholders are not filled in here: a step writes to addresses the
 * workflow's author chose, and messages to customers go through notify.customer, which checks
 * consent and the send window.
 */
export function mailRecipients(to: unknown): string[] | null {
  if (typeof to !== 'string') return null;
  const addresses = [...new Set(to.split(',').map((a) => a.trim()).filter(Boolean))];
  return addresses.length >= 1 && addresses.length <= MAIL_LIMITS.recipients && addresses.every(isMailAddress) ? addresses : null;
}

/** Every problem with an smtp.send step's recipients, subject and text. */
export function mailParamIssues(params: Readonly<Record<string, unknown>> | undefined): MailParamIssue[] {
  const issues: MailParamIssue[] = [];
  if (params?.to !== undefined && !mailRecipients(params.to)) {
    issues.push({
      code: 'BAD_MAIL',
      message: `to: 1 to ${MAIL_LIMITS.recipients} email addresses, separated by commas; a field such as {{customer.email}} is not filled in here (messages to customers go through notify.customer)`,
    });
  }
  for (const [name, max] of [['subject', MAIL_LIMITS.subject], ['text', MAIL_LIMITS.text]] as const) {
    const value = params?.[name];
    if (typeof value !== 'string') continue;
    if (!value.trim()) issues.push({ code: 'BAD_MAIL', message: `${name}: must not be empty` });
    else if (value.length > max) issues.push({ code: 'BAD_MAIL', message: `${name}: ${value.length} characters; at most ${max}` });
    else if (name === 'subject' && /[\r\n]/.test(value)) issues.push({ code: 'BAD_MAIL', message: 'subject: one line' });
    else issues.push(...textTemplateIssues(value, name));
  }
  return issues;
}
