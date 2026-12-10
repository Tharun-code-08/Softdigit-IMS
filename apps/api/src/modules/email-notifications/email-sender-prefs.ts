import {
  EMAIL_NOTIFICATIONS_CONFIG_PREFIX,
  EMPTY_SENDER_PREFS,
  MAX_DISPLAY_NAME_LENGTH,
  MAX_SIGNATURE_LENGTH,
  type EmailSenderPrefs,
} from './email-notifications.constants';

const EMAIL_FORBIDDEN = /[\s,;<>]/;

/** One plain address: local@domain.tld, no separators or angle brackets. */
export function isPlainEmailAddress(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const email = value.trim();
  if (email.length > 254 || EMAIL_FORBIDDEN.test(email)) return false;
  const at = email.indexOf('@');
  if (at < 1 || at !== email.lastIndexOf('@')) return false;
  const domain = email.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  return dot > 0 && dot < domain.length - 1;
}

/** What the workspace typed, cleaned: anything that is not usable falls back to the default (empty). */
export function normalizeSenderPrefs(raw: unknown): EmailSenderPrefs {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_SENDER_PREFS };
  const source = raw as Partial<Record<keyof EmailSenderPrefs, unknown>>;
  const replyTo = typeof source.replyTo === 'string' ? source.replyTo.trim().toLowerCase() : '';
  // A display name goes into a From header: no control characters, quotes or angle brackets.
  const displayName =
    typeof source.displayName === 'string'
      ? source.displayName.replace(/[\u0000-\u001f\u007f<>"]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_DISPLAY_NAME_LENGTH)
      : '';
  const signature =
    typeof source.signature === 'string'
      ? source.signature.replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, MAX_SIGNATURE_LENGTH)
      : '';
  return { replyTo: isPlainEmailAddress(replyTo) ? replyTo : '', displayName, signature };
}

/** A shop's own values win over the company's, field by field. */
export function mergeSenderPrefs(company: EmailSenderPrefs, shop: EmailSenderPrefs | null): EmailSenderPrefs {
  if (!shop) return company;
  return {
    replyTo: shop.replyTo || company.replyTo,
    displayName: shop.displayName || company.displayName,
    signature: shop.signature || company.signature,
  };
}

/** The company-wide sender preferences, for mail that is sent without a request (the relay's Reply-To and name). */
export async function readCompanySenderPrefs(
  prisma: { systemSetting: { findUnique: (args: { where: { key: string } }) => PromiseLike<{ value: unknown } | null> } },
  companyId: string,
): Promise<EmailSenderPrefs> {
  const row = await prisma.systemSetting.findUnique({
    where: { key: `${EMAIL_NOTIFICATIONS_CONFIG_PREFIX}:company:${companyId}` },
  });
  const value = row?.value as { sender?: unknown } | null | undefined;
  return normalizeSenderPrefs(value?.sender);
}
