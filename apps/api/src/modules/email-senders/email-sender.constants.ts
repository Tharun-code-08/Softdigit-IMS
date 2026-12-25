export const PUBLIC_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'yahoo.com',
  'yahoo.co.in',
  'icloud.com',
  'me.com',
  'proton.me',
  'protonmail.com',
  'aol.com',
  'zoho.com',
  'zoho.in',
  'rediffmail.com',
]);

export const SENDER_OTP_EXPIRY_MINUTES = 10;
export const SENDER_OTP_MAX_ATTEMPTS = 5;

export const NO_VERIFIED_SENDER_MESSAGE =
  'Configure and verify a sender email in Settings > Customization > Email Notifications.';

export type SenderSmtpConfig = {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
};

/**
 * How long a send waits for a workspace's own mail server, in milliseconds: to set up the session (connect, greeting and
 * TLS), and then for every answer. Both are twice what the platform's provider gets, because that server may be slower: it
 * may look up who is calling before it greets, and scan a message before it says that it took it. A send that waits longer
 * fails like any other failed send. A file leaves as one large write, which has to be out within one to two times the
 * `socketTimeout`: 1 Mbit/s is enough for 10 MB.
 */
export const SENDER_SMTP_WAITS = { connectionTimeout: 30_000, socketTimeout: 120_000 };

/**
 * The most time a whole send over a workspace's own mail server takes, however that server answers. It has to end well
 * before another worker may take the email (CLAIM_TTL_MS).
 */
export const SENDER_SMTP_SEND_MS = 5 * 60_000;

export const GMAIL_SMTP_PRESET: Omit<SenderSmtpConfig, 'user' | 'password'> = {
  host: 'smtp.gmail.com',
  port: 587,
  secure: false,
};

export const OUTLOOK_SMTP_PRESET: Omit<SenderSmtpConfig, 'user' | 'password'> = {
  host: 'smtp-mail.outlook.com',
  port: 587,
  secure: false,
};

export const ZOHO_SMTP_PRESET: Omit<SenderSmtpConfig, 'user' | 'password'> = {
  host: 'smtp.zoho.com',
  port: 587,
  secure: false,
};

/**
 * How TLS starts follows from the port of a mail server: 465 is TLS from the first byte (`secure`), and the other mail
 * ports start in plain text and change to TLS before the sign-in (STARTTLS).
 */
export function isTlsFromTheStart(port: number): boolean {
  return port === 465;
}

type ResolvedSenderBase = {
  senderId: string;
  fromEmail: string;
  fromName: string;
  replyTo: string;
  senderEmail: string;
  displayName: string;
};

/** The workspace's own mail server. */
export type ResolvedSmtpSender = ResolvedSenderBase & { mode: 'tenant_smtp'; smtp: SenderSmtpConfig };

/**
 * The workspace's address on the platform's mail domain, sent through the platform's mail
 * provider and counted against the workspace's daily cap (recipients a day).
 */
export type ResolvedWorkspaceAddressSender = ResolvedSenderBase & { mode: 'workspace_address'; companyId: string; dailyCap: number };

/**
 * An address on the workspace's own domain, sent through the platform's mail provider once the provider has
 * verified the domain's DKIM records (mail plan 3.2). Counted against the same daily cap as a workspace address.
 */
export type ResolvedDomainSender = ResolvedSenderBase & { mode: 'own_domain'; companyId: string; dailyCap: number };

export type ResolvedTenantSender = ResolvedSmtpSender | ResolvedWorkspaceAddressSender | ResolvedDomainSender;

/**
 * The workspace has no sender of its own: its mail goes from the platform address as
 * "<business> via SoftdigitIMS", with replies to the business's own email. Counted against a
 * daily cap per workspace and paused with it when bounces or spam complaints pile up.
 */
export type ResolvedRelaySender = {
  mode: 'platform_relay';
  companyId: string;
  /** The business's name: shown before "via SoftdigitIMS". */
  fromName: string;
  /** The business's own email: where replies go. */
  replyTo: string;
  dailyCap: number;
};

/** Who a business document can be sent as: its own server, its Softdigit address, or the platform address. */
export type ResolvedBusinessSender = ResolvedTenantSender | ResolvedRelaySender;

/** How a business send went out, as reported to the web app (`sentVia`). */
export type SentVia = 'own_smtp' | 'workspace' | 'own_domain' | 'relay';

export function sentViaOf(mode: ResolvedBusinessSender['mode']): SentVia {
  if (mode === 'tenant_smtp') return 'own_smtp';
  if (mode === 'workspace_address') return 'workspace';
  if (mode === 'own_domain') return 'own_domain';
  return 'relay';
}

export function parseEmailDomain(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 0) return '';
  return email.slice(at + 1).toLowerCase().trim();
}

export function isPublicEmailDomain(domain: string): boolean {
  return PUBLIC_EMAIL_DOMAINS.has(domain.toLowerCase());
}

export function normalizeSenderEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isGmailDomain(email: string): boolean {
  const domain = parseEmailDomain(email);
  return domain === 'gmail.com' || domain === 'googlemail.com';
}
