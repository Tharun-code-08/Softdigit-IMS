import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { EmptyRow, Table, td, th } from '@/components/OpsBits';
import { buttonClass } from '@/components/ui/button';
import { Dialog } from '@/components/ui/Dialog';
import { InlineError } from '@/components/ui/InlineError';
import { StatusBadge, type StatusTone } from '@/components/ui/StatusBadge';
import { commsApi, when, type MailLogDays, type NoReplyMail, type NoReplyMailDetail, type NoReplySource, type NoReplyStatus, type NoReplyType } from '@/lib/ops-api';
import { rowOpenProps } from '@/lib/row-open';

export const DELIVERY_TONE: Record<string, StatusTone> = { DELIVERED: 'success', SENT: 'info', PENDING_PDF: 'neutral', PENDING_SEND: 'neutral', QUEUED: 'neutral', FAILED: 'danger', BOUNCED: 'danger', COMPLAINED: 'danger', SUPPRESSED: 'warning' };
export const SENT_VIA: Record<string, string> = { relay: 'via SoftdigitIMS', workspace: 'workspace address', own_smtp: 'own mail server', own_domain: 'own domain' };
export const FAILURE: Record<string, string> = {
  NO_SENDER: 'no sender',
  PAUSED: 'paused',
  CAP_REACHED: 'daily limit',
  SUPPRESSED: 'blocked address',
  PDF_FAILED: 'no PDF',
  PROVIDER_REJECTED: 'rejected',
  TRANSIENT: 'mail server down',
  STUCK: 'stopped',
};

export const NO_REPLY_STATUSES: NoReplyStatus[] = ['QUEUED', 'SENT', 'DELIVERED', 'FAILED', 'SUPPRESSED', 'BOUNCED', 'COMPLAINED'];
export const NO_REPLY_STATUS_LABEL: Record<NoReplyStatus, string> = {
  QUEUED: 'queued',
  SENT: 'sent',
  DELIVERED: 'delivered',
  FAILED: 'failed',
  SUPPRESSED: 'blocked address',
  BOUNCED: 'bounced',
  COMPLAINED: 'reported as spam',
};
export const NO_REPLY_TYPES: NoReplyType[] = ['security', 'account', 'notice', 'internal', 'business'];
export const NO_REPLY_TYPE_LABEL: Record<NoReplyType, string> = {
  security: 'Codes and security',
  account: 'Account',
  notice: 'Workspace notice',
  internal: 'To operators',
  business: 'Workspace mail',
};

/** Names for the templates people will meet most; anything else shows its id in words. */
const TEMPLATE_LABEL: Record<string, string> = {
  password_reset_otp: 'Password reset code',
  password_reset_link: 'Password reset link',
  signup_code: 'Sign-up code',
  step_up_code: 'Confirmation code',
  platform_step_up_code: 'Control Center code',
  phone_sign_in_code: 'Sign-in code',
  email_change_code: 'Email change code',
  email_change_link: 'Email change link',
  security_alert: 'Security alert',
  backup_delivery: 'Backup',
  user_invite: 'Team invitation',
  account_notice: 'Account notice',
  workspace_notice: 'Workspace notice',
  subscription_receipt: 'Subscription receipt',
  lifecycle_campaign: 'Lifecycle email',
  operator_alert: 'Operator alert',
  ops_page: 'On-call page',
  sales_lead_ack: 'Sales enquiry reply',
  dunning: 'Payment reminder (dunning)',
  invoice_created: 'Invoice',
  payment_received: 'Payment receipt',
  payment_reminder: 'Payment reminder',
  payment_request: 'Payment request',
  sales_quotation_customer: 'Quotation',
  sales_order_customer: 'Sales order',
  purchase_order_supplier: 'Purchase order',
  rfq_invite: 'RFQ invitation',
  supplier_portal_link: 'Supplier portal link',
  customer_statement: 'Customer statement',
  supplier_statement: 'Supplier statement',
};

export function templateLabel(template: string | null): string {
  if (!template) return 'Not recorded';
  return TEMPLATE_LABEL[template] ?? template.replace(/_/g, ' ');
}

/** The template's name under its type, or null when it only repeats the type ("Workspace notice · Workspace notice"). */
export function templateNote(type: NoReplyType, template: string | null): string | null {
  const label = templateLabel(template);
  return label.toLowerCase() === NO_REPLY_TYPE_LABEL[type].toLowerCase() ? null : label;
}

export function SearchForm({ label, placeholder, initial, onSearch, hint }: { label: string; placeholder: string; initial: string; onSearch: (q: string) => void; hint?: ReactNode }) {
  const [value, setValue] = useState(initial);
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        onSearch(value.trim());
      }}
    >
      <label className="text-sm">
        <span className="block text-slate-700">{label}</span>
        <input type="search" value={value} onChange={(e) => setValue(e.target.value)} placeholder={placeholder} className="mt-1 w-72 max-w-full rounded-md border border-slate-300 bg-white px-3 py-1.5" />
        {hint && <span className="mt-1 block max-w-xs text-xs text-slate-500">{hint}</span>}
      </label>
      <button type="submit" className={buttonClass('secondary')}>
        Search
      </button>
    </form>
  );
}

/** Failure codes the status badge already says (blocked address, reported as spam): not repeated under it. */
const REPEATS_STATUS: Record<string, true> = { SUPPRESSED: true, COMPLAINT: true };

export function FailureNote({ code, error }: { code?: string | null; error: string | null }) {
  if (!code && !error) return <>–</>;
  return (
    <>
      {code && <span className="mr-1 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-700">{FAILURE[code] ?? code.toLowerCase()}</span>}
      {error}
    </>
  );
}

export function NoReplyStatusBadge({ status }: { status: NoReplyStatus }) {
  return <StatusBadge status={status} tone={DELIVERY_TONE[status] ?? 'neutral'} label={NO_REPLY_STATUS_LABEL[status] ?? status.toLowerCase()} />;
}

const ORIGIN = /^https?:\/\/[a-z0-9.-]+(?::\d{1,5})?$/i;

/**
 * The document the frame shows: the server-cleaned text under a content policy that loads nothing but inline styles
 * and images from data: or the given origins. The frame is sandboxed with no permissions, so even markup the server
 * missed cannot run, submit, navigate or reach this page.
 */
export function mailFrameDocument(html: string, imageOrigins: string[]): string {
  const images = ['data:', ...imageOrigins.filter((o) => ORIGIN.test(o))].join(' ');
  const policy = `default-src 'none'; img-src ${images}; style-src 'unsafe-inline'; font-src 'none'; base-uri 'none'; form-action 'none'`;
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${policy}">`,
    '<meta name="referrer" content="no-referrer">',
    '<style>body{margin:0;padding:12px;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;color:#0f172a;word-wrap:break-word}.link-removed{color:inherit;text-decoration:none;cursor:default}.link-removed::after{content:" (link removed)";color:#64748b;font-style:italic;font-size:.85em;font-weight:normal}.image-removed{color:#64748b;font-style:italic}</style>',
    `</head><body>${html}</body></html>`,
  ].join('');
}

export function MailBodyFrame({ html, imageOrigins }: { html: string; imageOrigins: string[] }) {
  return <iframe title="Email text" sandbox="" referrerPolicy="no-referrer" srcDoc={mailFrameDocument(html, imageOrigins)} className="h-[28rem] w-full card" />;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7rem_1fr] gap-2 py-1 text-sm">
      <dt className="text-slate-500">{label}</dt>
      <dd className="min-w-0 break-words text-slate-900">{children}</dd>
    </div>
  );
}

const address = (list: string[]) => (list.length ? <span className="font-mono text-xs">{list.join(', ')}</span> : '–');

/** One email: who sent it to whom, about what, how it went and, where it may be shown, what it said. Opening it is audited. */
export function MailDetailDialog({ source, id, onClose }: { source: NoReplySource; id: string; onClose: () => void }) {
  // Each load is an audit row: never refetched behind the operator's back.
  const detail = useQuery<NoReplyMailDetail>({
    queryKey: ['comms', 'no-reply-mail', source, id],
    queryFn: () => commsApi.noReplyMailDetail(source, id),
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const m = detail.data;
  return (
    <Dialog title={m ? (m.subject ?? '(no subject)') : 'Email'} description={m ? [NO_REPLY_TYPE_LABEL[m.type], templateNote(m.type, m.template)].filter(Boolean).join(' · ') : undefined} onClose={onClose} size="lg">
      {detail.isPending && <p className="text-sm text-slate-500">Loading…</p>}
      {detail.isError && <InlineError error={detail.error} onRetry={() => void detail.refetch()} />}
      {m && (
        <div className="space-y-4">
          <dl className="divide-y divide-slate-100">
            <Field label="From">{m.from ? <>{m.from.name ? `${m.from.name} ` : ''}<span className="font-mono text-xs">&lt;{m.from.email}&gt;</span></> : 'Not recorded (sent before this was kept)'}</Field>
            <Field label="Reply-To">{m.replyTo ? <span className="font-mono text-xs">{m.replyTo}</span> : '–'}</Field>
            <Field label="To"><span className="font-mono text-xs">{m.to}</span></Field>
            {m.cc.length > 0 && <Field label="Cc">{address(m.cc)}</Field>}
            {m.bcc.length > 0 && <Field label="Bcc">{address(m.bcc)}</Field>}
            <Field label="Workspace">
              {m.companyId ? (
                <Link className="underline" to={`/tenants/${m.companyId}`}>
                  {m.companyName ?? 'Tenant'}
                </Link>
              ) : (
                '–'
              )}
            </Field>
            {m.document && (
              <Field label="Document">
                {m.document.type} {m.document.number ?? ''}
              </Field>
            )}
            {m.attachments.length > 0 && <Field label="Attachments">{m.attachments.join(', ')}</Field>}
            <Field label="Status">
              <NoReplyStatusBadge status={m.status} />
              {m.attempts > 1 && <span className="ml-2 text-xs text-slate-500">{m.attempts} attempts</span>}
              {(m.failureCode || m.failureReason) && (
                <span className="mt-1 block text-xs text-slate-600">
                  <FailureNote code={m.failureCode} error={m.failureReason} />
                </span>
              )}
            </Field>
          </dl>
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Timeline</h3>
            <ol className="mt-1 space-y-0.5 text-sm">
              {m.timeline.map((e) => (
                <li key={`${e.event}-${e.at}`} className="flex gap-3">
                  <span className="w-44 shrink-0 whitespace-nowrap text-slate-500">{when(e.at)}</span>
                  <span>{e.label}</span>
                </li>
              ))}
            </ol>
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Text</h3>
            {m.body ? (
              <div className="mt-1 space-y-1">
                <MailBodyFrame html={m.body.html} imageOrigins={m.body.imageOrigins} />
                <p className="text-xs text-slate-500">{m.bodyNote.text}</p>
              </div>
            ) : (
              <p className="mt-1 rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-600">{m.bodyNote.text}</p>
            )}
          </div>
        </div>
      )}
      <div className="mt-4 flex justify-end">
        <button type="button" className={buttonClass('secondary')} onClick={onClose}>
          Close
        </button>
      </div>
    </Dialog>
  );
}

/** Rows of no-reply mail; "Open" shows one in the detail dialog. */
function MailType({ type, template }: { type: NoReplyType; template: string | null }) {
  const note = templateNote(type, template);
  return (
    <>
      {NO_REPLY_TYPE_LABEL[type]}
      {note && <span className="block text-xs text-slate-500">{note}</span>}
    </>
  );
}

export function NoReplyMailTable({ items, loading, caption, onOpen, onWorkspace, hideRecipient = false }: { items: NoReplyMail[]; loading: boolean; caption: string; onOpen: (mail: NoReplyMail) => void; onWorkspace?: (mail: NoReplyMail) => void; hideRecipient?: boolean }) {
  const cols = hideRecipient ? 6 : 7;
  return (
    <Table
      caption={caption}
      head={
        <>
          <th className={th}>When</th>
          <th className={th}>Type</th>
          {!hideRecipient && <th className={th}>Recipient</th>}
          <th className={th}>Subject</th>
          <th className={th}>Workspace</th>
          <th className={th}>Status</th>
          <th className={th}>
            <span className="sr-only">Open</span>
          </th>
        </>
      }
    >
      {loading && <EmptyRow cols={cols}>Loading…</EmptyRow>}
      {!loading && items.length === 0 && <EmptyRow cols={cols}>No emails match.</EmptyRow>}
      {items.map((r) => (
        <tr key={`${r.source}:${r.id}`} {...rowOpenProps(() => onOpen(r))}>
          <td className={`${td} whitespace-nowrap`}>{when(r.createdAt)}</td>
          <td className={td}>
            <MailType type={r.type} template={r.template} />
          </td>
          {!hideRecipient && <td className={`${td} font-mono text-xs`}>{r.recipient}</td>}
          <td className={`${td} max-w-xs`}>
            {r.subject ?? <span className="text-slate-400">(no subject)</span>}
            {r.documentNumber && <span className="block text-xs text-slate-500">{r.entityType} {r.documentNumber}</span>}
          </td>
          <td className={td}>
            {r.companyId ? (
              onWorkspace ? (
                <button type="button" className="text-left underline" onClick={() => onWorkspace(r)} title="Show only this workspace's mail">
                  {r.companyName ?? 'Tenant'}
                </button>
              ) : (
                <Link className="underline" to={`/tenants/${r.companyId}`}>
                  {r.companyName ?? 'Tenant'}
                </Link>
              )
            ) : (
              <span className="text-slate-400">–</span>
            )}
          </td>
          <td className={td}>
            <NoReplyStatusBadge status={r.status} />
            {r.failureCode && !REPEATS_STATUS[r.failureCode] && <span className="block text-xs text-slate-500">{FAILURE[r.failureCode] ?? r.failureCode.toLowerCase()}</span>}
          </td>
          <td className={td}>
            <button type="button" className={buttonClass('secondary', 'sm')} onClick={() => onOpen(r)} aria-label={`Open the email to ${r.recipient}: ${r.subject ?? 'no subject'}`}>
              Open
            </button>
          </td>
        </tr>
      ))}
    </Table>
  );
}

/** What is never kept, and when text goes: shown under both lists. */
export function StorageNote({ bodyDays, logDays }: { bodyDays?: number; logDays?: MailLogDays }) {
  return (
    <p className="rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-600">
      Codes, sign-in and reset links, security alerts, backups and team invitations are logged without their text. Quotations, RFQ invitations and supplier portal links carry a link that signs the recipient in, so their text is not shown here. Links in any email
      shown here are removed, and outside images are not loaded.
      {bodyDays ? ` The text of a workspace's email is cleared ${bodyDays} days after sending.` : ''}
      {logDays ? ` Document emails (quotations, invoices and other documents) are kept ${logDays.documents} days; all other mail ${logDays.other} days.` : ''}
    </p>
  );
}
