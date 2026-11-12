import * as nodemailer from 'nodemailer';
import { assertAllowedHost, EgressBlockedError, resolvePublic, type EgressPolicy, type Resolver } from '@/common/net/safe-egress';
import { ALLOWED_SMTP_PORTS } from '@/common/utils/public-host';

/**
 * A tenant's own mail server (#195): an SMTP connection of the Integration Hub.
 * Mail leaves through the same rules as a webhook, as far as they apply to a
 * mail server: only a host on the egress allowlist, on a mail port, at a public
 * address the connection is pinned to; and never without TLS, since the
 * session carries the mailbox's password.
 */

/** Send an email through the company's own mail server (a workflow step). */
export const SMTP_SEND_ACTION = 'smtp.send';

/** The port a scheme means when the address names none. */
const DEFAULT_PORT = { smtp: 587, smtps: 465 } as const;
const HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export type SmtpServer = {
  readonly host: string;
  readonly port: number;
  /** True for TLS from the first byte (smtps); false for STARTTLS, which is then required. */
  readonly secure: boolean;
};

/** A mail server's address as a connection stores it: smtp://host:587 or smtps://host:465. */
export const smtpUrl = (server: SmtpServer) => `${server.secure ? 'smtps' : 'smtp'}://${server.host}:${server.port}`;

/**
 * Reads a mail server's address. `smtp://host` upgrades with STARTTLS and stops when the server
 * does not offer it; `smtps://host` is TLS from the start. Throws an Error that says what to give.
 */
export function parseSmtpUrl(raw: unknown): SmtpServer {
  const shape = "A mail server's address is smtp://host:587 (STARTTLS) or smtps://host:465 (TLS)";
  const m = typeof raw === 'string' ? /^(smtps?):\/\/([^/:?#@\s]+)(?::(\d{1,5}))?\/?$/i.exec(raw.trim()) : null;
  if (!m) throw new Error(`${shape}, with no user, path or query`);
  const scheme = m[1].toLowerCase() as keyof typeof DEFAULT_PORT;
  const host = m[2].toLowerCase().replace(/\.$/, '');
  if (!HOST.test(host)) throw new Error(`${shape}: ${m[2].slice(0, 80)} is not a host name`);
  const port = m[3] ? Number(m[3]) : DEFAULT_PORT[scheme];
  if (!ALLOWED_SMTP_PORTS.has(port)) throw new Error(`A mail server's port is one of ${[...ALLOWED_SMTP_PORTS].join(', ')}`);
  return { host, port, secure: scheme === 'smtps' };
}

export type MailAddress = { readonly name?: string; readonly address: string };

const ADDRESS = /^[^\s@<>(),;:"\\[\]]{1,64}@(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

/** An email address the hub will send to or from: one mailbox, no comments, groups or routes. */
export const isMailAddress = (v: unknown): v is string => typeof v === 'string' && v.length <= 254 && ADDRESS.test(v);

/** `Name <address>` or `address`, as a From or Reply-To header gives it; null when it is neither. */
export function parseMailAddress(raw: unknown): MailAddress | null {
  if (typeof raw !== 'string' || /[\r\n\0]/.test(raw)) return null;
  const text = raw.trim();
  const named = /^"?([^"<>]{1,100}?)"?\s*<([^<>\s]+)>$/.exec(text);
  if (named) return isMailAddress(named[2]) ? { name: named[1].trim(), address: named[2] } : null;
  return isMailAddress(text) ? { address: text } : null;
}

/** How the adapter reaches one mailbox. */
export type SmtpAccess = {
  readonly server: SmtpServer;
  /** Who its mail is from. */
  readonly from: MailAddress;
  readonly replyTo?: MailAddress;
  /** The mailbox's user name and its password from the vault, revealed once per use of the access. */
  credentials(purpose: string): Promise<{ user: string; pass: string }>;
};

/** A session or message the server did not take; `retryable` when the same attempt may succeed later. */
export class SmtpError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    /** The SMTP reply code (535, 550, …), when the server gave one. */
    readonly responseCode?: number,
  ) {
    super(message);
    this.name = 'SmtpError';
  }
}

/** What the adapter asks of a transport: nodemailer's, or a test's. */
export interface SmtpTransport {
  verify(): Promise<unknown>;
  sendMail(mail: Record<string, unknown>): Promise<{ messageId?: string; accepted?: unknown[]; rejected?: unknown[] }>;
  close(): void;
}

export type SmtpTransportOptions = {
  /** The checked address the connection is pinned to. */
  readonly address: string;
  /** The server's name, for SNI and the certificate check. */
  readonly servername: string;
  readonly port: number;
  readonly secure: boolean;
  readonly user: string;
  readonly pass: string;
  readonly timeoutMs: number;
};

export type SmtpDeps = { resolve?: Resolver; createTransport?: (options: SmtpTransportOptions) => SmtpTransport };

export type SmtpCall = {
  readonly policy: EgressPolicy;
  readonly deps?: SmtpDeps;
  /** Why the password is used, for the vault's audit trail. */
  readonly purpose: string;
};

/** A mail session may take longer than a webhook: a greeting, a TLS upgrade, a sign-in. Still bounded. */
export const SMTP_TIMEOUT_MS = 15_000;

/**
 * What nodemailer is given, to the checked address: TLS always (STARTTLS is required, never
 * opportunistic), the certificate checked against the server's name, TLS 1.2 or later, and every
 * wait bounded.
 */
export const smtpTransportOptions = (o: SmtpTransportOptions) => ({
  host: o.address,
  port: o.port,
  secure: o.secure,
  requireTLS: !o.secure,
  servername: o.servername,
  tls: { servername: o.servername, minVersion: 'TLSv1.2' as const },
  auth: { user: o.user, pass: o.pass },
  connectionTimeout: o.timeoutMs,
  greetingTimeout: o.timeoutMs,
  socketTimeout: o.timeoutMs,
  dnsTimeout: o.timeoutMs,
});

const nodemailerTransport = (o: SmtpTransportOptions): SmtpTransport => nodemailer.createTransport(smtpTransportOptions(o) as never) as unknown as SmtpTransport;

/** The mail server's host, checked against the allowlist: before any DNS lookup or secret. */
export function assertSmtpTarget(server: SmtpServer, policy: EgressPolicy): string {
  if (!ALLOWED_SMTP_PORTS.has(server.port)) throw new EgressBlockedError(`Mail server port ${server.port} is not a mail port`);
  return assertAllowedHost(server.host, policy, 'Mail server');
}

type MailerError = Error & { code?: string; responseCode?: number; response?: string };

/** One line of what the server or the network said, without the reply's continuation dashes. */
const said = (err: MailerError) => (err.response ?? err.message ?? 'failed').replace(/\s+/g, ' ').trim().slice(0, 300);

/** Network trouble that may pass: no connection, a reset, a timeout, a DNS failure. */
const NETWORK = new Set(['ECONNECTION', 'ESOCKET', 'ETIMEDOUT', 'EDNS', 'ECONNRESET', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN']);

/**
 * A nodemailer failure as the hub classifies it. A 4yz reply is the server asking to try again
 * later (RFC 5321 §4.2.1), as is network trouble; a 5yz reply, a refused sign-in or a TLS failure
 * (no STARTTLS, a certificate for another name) needs a person.
 */
export function smtpError(err: unknown): SmtpError {
  if (err instanceof SmtpError) return err;
  const e = err as MailerError;
  const code = typeof e.responseCode === 'number' ? e.responseCode : undefined;
  const what = e.code === 'EAUTH' ? 'sign-in refused: ' : e.code === 'ETLS' ? 'TLS failed: ' : '';
  if (code !== undefined) return new SmtpError(`${what}${said(e)}`, code >= 400 && code < 500, code);
  return new SmtpError(`${what}${said(e)}`, NETWORK.has(e.code ?? ''));
}

/**
 * Opens a transport to the mailbox's server and runs `use` with it. In this order: the host must
 * be on the allowlist, every address it resolves to must be public, and only then is the password
 * revealed. The connection goes to an address that was checked, an IPv4 one when the server has one.
 */
async function withTransport<T>(access: SmtpAccess, call: SmtpCall, use: (transport: SmtpTransport) => Promise<T>): Promise<T> {
  const host = assertSmtpTarget(access.server, call.policy);
  const addresses = await resolvePublic(host, call.deps?.resolve, 'Mail server');
  const address = addresses.find((a) => a.family === 4) ?? addresses[0];
  let user: string;
  let pass: string;
  try {
    ({ user, pass } = await access.credentials(call.purpose));
  } catch (err) {
    // A missing secret or vault needs a person; the value is never echoed.
    throw new SmtpError(`password: ${(err as Error).message}`, false);
  }
  const transport = (call.deps?.createTransport ?? nodemailerTransport)({
    address: address.address,
    servername: host,
    port: access.server.port,
    secure: access.server.secure,
    user,
    pass,
    timeoutMs: Math.max(call.policy.timeoutMs, SMTP_TIMEOUT_MS),
  });
  try {
    return await use(transport);
  } catch (err) {
    if (err instanceof EgressBlockedError) throw err;
    throw smtpError(err);
  } finally {
    try {
      transport.close();
    } catch {
      // A transport that never connected has nothing to close.
    }
  }
}

/** Connects, upgrades to TLS and signs in, then leaves: nothing is sent. For a connection test. */
export async function smtpVerify(access: SmtpAccess, call: SmtpCall): Promise<void> {
  await withTransport(access, call, async (transport) => {
    await transport.verify();
  });
}

export type SmtpMail = {
  readonly to: readonly string[];
  readonly subject: string;
  readonly text: string;
  /** Extra headers, such as the run's correlation id. */
  readonly headers?: Readonly<Record<string, string>>;
};

export type SmtpSent = { readonly messageId: string | null; readonly accepted: number; readonly rejected: readonly string[] };

/**
 * Sends one plain-text message from the mailbox. It is marked as generated by a machine
 * (`Auto-Submitted`, RFC 3834), so a vacation responder does not answer it, and nothing in it may
 * read a file or fetch a URL.
 */
export async function smtpSend(access: SmtpAccess, mail: SmtpMail, call: SmtpCall): Promise<SmtpSent> {
  return withTransport(access, call, async (transport) => {
    const info = await transport.sendMail({
      from: access.from,
      ...(access.replyTo ? { replyTo: access.replyTo } : {}),
      to: [...mail.to],
      subject: mail.subject,
      text: mail.text,
      headers: { 'Auto-Submitted': 'auto-generated', ...(mail.headers ?? {}) },
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    const rejected = (info.rejected ?? []).map((r) => (typeof r === 'string' ? r : String((r as { address?: unknown })?.address ?? r)));
    return { messageId: typeof info.messageId === 'string' && info.messageId ? info.messageId : null, accepted: (info.accepted ?? []).length, rejected };
  });
}
