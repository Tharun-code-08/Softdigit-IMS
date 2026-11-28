/**
 * Rules for mail received at a workspace's Softdigit address: what is kept, how much of it,
 * and how a message is matched to a conversation. Pure functions and constants only.
 */

export const MAIL_INBOUND_QUEUE = 'mail-inbound';

/** The largest original message that is read at all (Amazon accepts up to 40 MB). */
export const MAX_RAW_BYTES = 30 * 1024 * 1024;
export const MAX_TEXT_CHARS = 200_000;
export const MAX_HTML_CHARS = 500_000;
export const MAX_ATTACHMENTS = 20;
export const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;
export const MAX_ATTACHMENTS_TOTAL_BYTES = 25 * 1024 * 1024;
/** Attachments are sent on with the owner's copy only up to this much; the rest stay in the app. */
export const MAX_FORWARD_ATTACHMENT_BYTES = 10 * 1024 * 1024;
/** Messages a workspace's address keeps in one (Indian calendar) day; more are discarded. */
export const WORKSPACE_MAIL_DAILY_RECEIVE_CAP = 300;
/** A message with no reply headers joins a conversation with the same sender and subject this recent. */
export const THREAD_SUBJECT_WINDOW_DAYS = 30;

/** Never kept: files that run when opened. */
const BLOCKED_EXTENSIONS = new Set([
  'exe', 'bat', 'cmd', 'com', 'scr', 'pif', 'msi', 'msp', 'dll', 'cpl', 'hta', 'jar', 'js', 'jse', 'vbs', 'vbe', 'wsf', 'wsh',
  'ps1', 'psm1', 'lnk', 'reg', 'apk', 'app', 'dmg', 'iso', 'img', 'vhd', 'sh', 'scf', 'inf', 'gadget', 'chm',
]);
const BLOCKED_CONTENT_TYPES = new Set(['application/x-msdownload', 'application/x-msdos-program', 'application/x-sh', 'application/hta', 'application/java-archive']);

export function isBlockedAttachment(filename: string | undefined, contentType: string | undefined): boolean {
  const extension = String(filename ?? '').toLowerCase().split('.').pop() ?? '';
  // "invoice.pdf.exe": the last extension is the one the operating system runs.
  return BLOCKED_EXTENSIONS.has(extension) || BLOCKED_CONTENT_TYPES.has(String(contentType ?? '').toLowerCase().split(';')[0].trim());
}

/** A filename that is safe as part of a storage key and to show: no paths, no control characters. */
export function safeAttachmentName(filename: string | undefined, index: number): string {
  const base = String(filename ?? '')
    .replace(/[\\/]/g, '_')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '')
    .replace(/^\.+/, '')
    .trim()
    .slice(-120);
  return base || `attachment-${index + 1}`;
}

/** The subject without reply and forward prefixes ("Re: RE: Fwd: Quotation" -> "Quotation"). */
export function stripSubjectPrefixes(subject: string | undefined): string {
  let text = String(subject ?? '').replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 10; i += 1) {
    const next = text.replace(/^(?:re|fw|fwd|aw|wg|sv|tr|rv)\s*(?:\[\d+\])?\s*:\s*/i, '');
    if (next === text) break;
    text = next;
  }
  return text.slice(0, 300);
}

/** The form two subjects are compared in. */
export function subjectKey(subject: string | undefined): string {
  return stripSubjectPrefixes(subject).toLowerCase().slice(0, 200);
}

/**
 * The messages this one says it answers, nearest first: In-Reply-To, then References from
 * last to first. Each as written (with angle brackets) and as the id before the @, which for
 * mail we sent through Amazon SES is the provider's message id.
 */
export function replyReferences(inReplyTo: string | undefined, references: string | string[] | undefined): Array<{ header: string; id: string }> {
  const raw = [inReplyTo, ...[references ?? []].flat().reverse()];
  const seen = new Set<string>();
  const out: Array<{ header: string; id: string }> = [];
  for (const value of raw) {
    for (const match of String(value ?? '').match(/<[^<>\s]{3,300}>/g) ?? []) {
      if (seen.has(match)) continue;
      seen.add(match);
      out.push({ header: match, id: match.slice(1, -1).split('@')[0] });
    }
  }
  return out.slice(0, 30);
}

/** Cut to `max` characters, saying whether anything was cut. */
export function capText(value: string | false | undefined | null, max: number): { text: string | null; truncated: boolean } {
  if (!value) return { text: null, truncated: false };
  return value.length > max ? { text: value.slice(0, max), truncated: true } : { text: value, truncated: false };
}

/** Whether the message's own headers say a program sent it (an out-of-office reply, a list, a bounce). */
export function isAutoSubmitted(header: (name: string) => unknown): boolean {
  const auto = String(header('auto-submitted') ?? '').toLowerCase().trim();
  if (auto && auto !== 'no') return true;
  const precedence = String(header('precedence') ?? '').toLowerCase().trim();
  if (['bulk', 'junk', 'auto_reply', 'list'].includes(precedence)) return true;
  return Boolean(header('x-autoreply') || header('x-autorespond') || header('x-auto-response-suppress'));
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
