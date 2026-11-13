import { aKind } from '@/common/integrations/connection-kinds';
import { mailParamIssues, mailRecipients } from '@/common/integrations/smtp/mail-params';
import { SMTP_SEND_ACTION, SmtpError, smtpSend, type SmtpAccess, type SmtpCall, type SmtpDeps } from '@/common/integrations/smtp/smtp-client';
import { EgressBlockedError, egressPolicyFromEnv, type EgressPolicy } from '@/common/net/safe-egress';
import type { ConnectionTarget } from '@/modules/integrations/connections.service';
import type { Contract } from '../plugins/contract';
import type { ActionContext, ActionResult, TemplateFieldSource, WorkflowAction } from '../plugins/action-registry';
import { renderTemplate, templateRoots } from '../plugins/payload-template';

export type SmtpSendDeps = {
  /** A connection by name, in the run's company (ConnectionsService.lookup). */
  readonly connections: (name: string) => Promise<ConnectionTarget | null>;
  /** Loads the field values the subject and text name. */
  readonly fields?: TemplateFieldSource;
  readonly policy?: () => EgressPolicy;
  /** The DNS and mail transport, for tests: ConnectionsService.smtpDeps. */
  readonly smtp?: () => SmtpDeps;
};

/** A failure that needs a person: recorded as FAILED, not retried. */
const final = (detail: string): ActionResult => ({ performed: false, detail: `smtp: ${detail}`, retryable: false });

/** A failure as the runner records it: the server's own reply as classified, a blocked host as BLOCKED. */
export function smtpFailure(err: unknown): ActionResult {
  if (err instanceof EgressBlockedError) return { performed: false, detail: `smtp: blocked: ${err.message}`, retryable: false };
  if (err instanceof SmtpError) return { performed: false, detail: `smtp: ${err.message}`, retryable: err.retryable };
  // Not the mail server's answer: worth another attempt.
  return { performed: false, detail: `smtp: ${(err as Error).message}`, retryable: true };
}

const asText = (v: unknown) => (v === null || v === undefined ? '' : String(v));

/**
 * Sends an email through the company's own mail server (#195): a workflow step that writes to
 * addresses its author chose, such as the accounts team, from the mailbox an SMTP connection
 * names. Its subject and text may name fields as a webhook body does ({{invoice.number}}).
 *
 * - The mail server is reached under the hub's egress rules, and its password comes from the vault
 *   only after the host passed them.
 * - Delivery is at least once: a run retried after a timeout may send the message again.
 * - Messages to customers are not this step's: notify.customer checks consent and the send window.
 */
export class SmtpSendAction implements WorkflowAction {
  readonly type = SMTP_SEND_ACTION;
  readonly executable = true;
  readonly contract: Contract = {
    version: 1,
    strict: true,
    description: "Send a plain-text email through the company's own mail server (an SMTP connection).",
    params: {
      connection: { type: 'string', description: 'Name of an SMTP connection', required: true },
      to: { type: 'string', description: 'One to ten email addresses, separated by commas', required: true },
      subject: { type: 'string', description: 'One line; may use fields such as {{invoice.number}} (GET …/workflows/fields)', required: true },
      text: { type: 'string', description: 'The message, plain text; may use the same fields', required: true },
    },
  };

  constructor(private readonly deps: SmtpSendDeps) {}

  /** The mailbox of the SMTP connection the step names, in the run's company, or why there is none. */
  private async mailbox(name: unknown): Promise<{ access: SmtpAccess } | { failed: ActionResult }> {
    if (typeof name !== 'string') return { failed: final('no connection named') };
    const connection = await this.deps.connections(name);
    if (!connection) return { failed: final(`no connection named ${name}`) };
    if (connection.kind !== 'SMTP' || !connection.smtp) return { failed: final(`${name} is ${aKind(connection.kind)} connection, not a mail server`) };
    return { access: connection.smtp };
  }

  async execute(ctx: ActionContext, params?: Readonly<Record<string, unknown>>): Promise<ActionResult> {
    const mailbox = await this.mailbox(params?.connection);
    if ('failed' in mailbox) return mailbox.failed;
    const to = mailRecipients(params?.to);
    const issues = mailParamIssues(params);
    if (!to || typeof params?.subject !== 'string' || typeof params?.text !== 'string' || issues.length) {
      return final(issues[0]?.message ?? 'to, subject and text are required');
    }
    const template = { subject: params.subject, text: params.text };
    let rendered: { subject: unknown; text: unknown };
    try {
      const fields = this.deps.fields ? await this.deps.fields({ ...ctx }, templateRoots(template)) : {};
      rendered = renderTemplate(template, {
        'workflow.key': ctx.workflowKey ?? null,
        'workflow.version': ctx.workflowVersion ?? null,
        'workflow.node': ctx.nodeKey ?? null,
        correlationId: ctx.correlationId ?? null,
        ...fields,
      }) as typeof rendered;
    } catch {
      return { performed: false, detail: 'smtp: could not read the fields for its message', retryable: true };
    }
    // A field's value is data: it never adds a header line to the message.
    const subject = asText(rendered.subject).replace(/[\r\n\0]+/g, ' ').trim().slice(0, 255) || '(no subject)';
    const call: SmtpCall = {
      policy: (this.deps.policy ?? (() => egressPolicyFromEnv()))(),
      deps: this.deps.smtp?.() ?? {},
      purpose: `${this.type} for workflow v${ctx.workflowVersion ?? '?'} node ${ctx.nodeKey ?? '?'} (correlation ${ctx.correlationId ?? '-'})`,
    };
    try {
      const sent = await smtpSend(
        mailbox.access,
        { to, subject, text: asText(rendered.text), headers: ctx.correlationId ? { 'X-Correlation-Id': ctx.correlationId } : {} },
        call,
      );
      if (sent.rejected.length) return final(`sent to ${sent.accepted} of ${to.length} recipients: the server refused ${sent.rejected.join(', ').slice(0, 300)}`);
      return { performed: true, detail: `smtp: sent to ${to.length} recipient${to.length === 1 ? '' : 's'}`, providerRef: sent.messageId };
    } catch (err) {
      return smtpFailure(err);
    }
  }
}
