import { createVerify } from 'crypto';

/**
 * Amazon SNS HTTP(S) notifications: parsing and signature checking.
 *
 * Amazon SES reports what happened to a sent email (delivered, bounced, marked as spam) by
 * publishing to an SNS topic, and SNS posts each message to our webhook. Anyone can post to a
 * public URL, so a message is believed only when Amazon's signature on it checks out against
 * a certificate served from an SNS host.
 */

export type SnsMessageType = 'Notification' | 'SubscriptionConfirmation' | 'UnsubscribeConfirmation';

export type SnsMessage = {
  Type: SnsMessageType;
  MessageId: string;
  TopicArn: string;
  Message: string;
  Timestamp: string;
  SignatureVersion: string;
  Signature: string;
  SigningCertURL: string;
  Subject?: string;
  SubscribeURL?: string;
  Token?: string;
};

const TYPES: readonly string[] = ['Notification', 'SubscriptionConfirmation', 'UnsubscribeConfirmation'];
const REQUIRED = ['Type', 'MessageId', 'TopicArn', 'Message', 'Timestamp', 'SignatureVersion', 'Signature', 'SigningCertURL'] as const;

/** The message when `raw` is an SNS envelope with every signed field present as a string; otherwise null. */
export function parseSnsMessage(raw: unknown): SnsMessage | null {
  let body: unknown = raw;
  if (typeof raw === 'string') {
    try {
      body = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const fields = body as Record<string, unknown>;
  for (const key of REQUIRED) {
    if (typeof fields[key] !== 'string' || !fields[key]) return null;
  }
  if (!TYPES.includes(fields.Type as string)) return null;
  for (const key of ['Subject', 'SubscribeURL', 'Token']) {
    if (fields[key] != null && typeof fields[key] !== 'string') return null;
  }
  return fields as unknown as SnsMessage;
}

/** True for an https URL on an Amazon SNS host (sns.<region>.amazonaws.com), the only place its certificates and confirmation links live. */
export function isSnsUrl(value: string | undefined): boolean {
  if (!value) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return url.protocol === 'https:' && !url.username && !url.port && /^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$/.test(url.hostname);
}

/** The exact text Amazon signs: the listed fields, each as "Name\nvalue\n", in this order. */
export function snsStringToSign(message: SnsMessage): string {
  const names =
    message.Type === 'Notification'
      ? ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type']
      : ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'];
  let text = '';
  for (const name of names) {
    const value = (message as Record<string, unknown>)[name];
    // Subject is signed only when the message has one.
    if (value == null) continue;
    text += `${name}\n${String(value)}\n`;
  }
  return text;
}

export type FetchCertificate = (url: string) => Promise<string>;

/**
 * Whether Amazon signed `message`. The certificate must come from an SNS host; a URL anywhere
 * else is refused without being fetched, so a forged message cannot point us at its own key.
 */
export async function verifySnsSignature(message: SnsMessage, fetchCertificate: FetchCertificate): Promise<boolean> {
  if (!isSnsUrl(message.SigningCertURL) || !new URL(message.SigningCertURL).pathname.endsWith('.pem')) return false;
  const algorithm = message.SignatureVersion === '1' ? 'RSA-SHA1' : message.SignatureVersion === '2' ? 'RSA-SHA256' : null;
  if (!algorithm) return false;
  let certificate: string;
  try {
    certificate = await fetchCertificate(message.SigningCertURL);
  } catch {
    return false;
  }
  try {
    return createVerify(algorithm).update(snsStringToSign(message), 'utf8').verify(certificate, message.Signature, 'base64');
  } catch {
    return false;
  }
}

const certificates = new Map<string, { pem: string; at: number }>();
const CERTIFICATE_TTL_MS = 24 * 3_600_000;

/** Fetches an SNS signing certificate, remembering it for a day (Amazon rotates them rarely). */
export const fetchSnsCertificate: FetchCertificate = async (url) => {
  const cached = certificates.get(url);
  if (cached && Date.now() - cached.at < CERTIFICATE_TTL_MS) return cached.pem;
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5_000) });
  if (!response.ok) throw new Error(`certificate fetch failed: ${response.status}`);
  const pem = await response.text();
  if (!pem.includes('BEGIN CERTIFICATE') || pem.length > 16_384) throw new Error('not a certificate');
  if (certificates.size > 20) certificates.clear();
  certificates.set(url, { pem, at: Date.now() });
  return pem;
};
