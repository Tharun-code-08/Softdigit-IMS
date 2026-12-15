import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, sep } from 'path';

/**
 * Who may send what, checked on the source itself so that a new mail cannot slip past the rules:
 *
 *  - Mail that carries a code, a sign-in or confirmation link, or a workspace's data must go to its
 *    recipient only. That is what `sensitive: true` on `sendPlatformMail` does (no MAIL_BCC copy, and
 *    it still reaches an address whose other mail bounced). Every call site says so, or is on the short
 *    list below of ordinary notices that were reviewed and may be copied.
 *  - Nothing outside the mail service sends with `sendMail` directly: it skips the suppression list, the
 *    kind tag the delivery events are routed by, the sender rules and the mail log. The one exception is
 *    the copy of a customer's reply forwarded to the workspace owner.
 *  - A workspace's mail from the platform address is written to the system email log unless the caller's
 *    outbox row records it (`outboxLogged`). Only the two outbox writers may say so: anywhere else the flag
 *    would hide a send from the Control Center.
 */
const SRC = join(__dirname, '..', '..');

/** Ordinary notices that carry no code or secret link and may be copied to MAIL_BCC. Add a file here only after reading its mail. */
const ORDINARY_NOTICES = new Set([
  'modules/auth/account-emails.service.ts', // "your password was changed", "new sign-in" notices: no code, no link that acts
  'modules/email-senders/workspace-notices.service.ts', // a workspace's address paused or resumed, support access
  'modules/subscription-lifecycle/platform-lifecycle-mail.service.ts', // trial and billing messages, receipts
  'modules/platform-notifications/platform-notification.service.ts', // alerts to the platform's own administrators (kind: internal)
  'modules/platform-leads/sales-leads.service.ts', // "we have your request" to someone who filled in the Talk-to-us form: no code, no link
  'modules/platform-notifications/ops-pager.service.ts', // critical-alert pages to the on-call list (kind: internal); the link only opens the Control Center
]);

/** Files that may pass `outboxLogged` (their outbox row is the log), besides the mail service that defines it. */
const MAY_SKIP_RELAY_LOG = new Set([
  'common/mail/mail.service.ts',
  'modules/business-mail/business-mail.service.ts', // sendPrepared: every prepared mail has its outbox row
  'modules/document-email/document-email.service.ts', // sendMailForPayload: every document mail has its outbox row
]);

/** Files that may call `sendMail` directly. */
const MAY_CALL_SEND_MAIL = new Set([
  'common/mail/mail.service.ts',
  'modules/mail-inbox/mail-inbound.service.ts', // the forward copy: its own kind, never copied, never suppressing anyone
]);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : sourceFiles(path);
    return name.endsWith('.ts') && !name.endsWith('.spec.ts') && !name.endsWith('.d.ts') ? [path] : [];
  });
}

/** The text between the parentheses of a call that starts at `open` (the "("), strings skipped. */
function callArguments(text: string, open: number): string {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      for (i += 1; i < text.length && text[i] !== ch; i += 1) if (text[i] === '\\') i += 1;
      continue;
    }
    if (ch === '(') depth += 1;
    if (ch === ')') {
      depth -= 1;
      if (depth === 0) return text.slice(open + 1, i);
    }
  }
  return text.slice(open + 1);
}

const files = sourceFiles(SRC).map((path) => ({ rel: relative(SRC, path).split(sep).join('/'), text: readFileSync(path, 'utf8') }));

describe('platform mail call sites', () => {
  const calls = files.flatMap(({ rel, text }) =>
    [...text.matchAll(/\bsendPlatformMail(?:Later)?\(/g)]
      .filter((m) => !/async\s+$/.test(text.slice(Math.max(0, (m.index ?? 0) - 8), m.index)))
      .map((m) => ({ rel, args: callArguments(text, (m.index ?? 0) + m[0].length - 1) }))
      // sendPlatformMailLater falls back to sendPlatformMail with the very arguments it was given (never
      // sensitive, which the queue refuses): the caller's own call site is the one that is checked.
      .filter((c) => c.args.trim() !== 'args'),
  );

  it('finds the call sites it is meant to check', () => {
    expect(calls.length).toBeGreaterThan(15);
  });

  it('marks every mail that carries a code or a link sensitive, unless it is a reviewed ordinary notice', () => {
    const offenders = calls.filter((c) => !/\bsensitive:\s*true\b/.test(c.args) && !ORDINARY_NOTICES.has(c.rel)).map((c) => c.rel);
    expect([...new Set(offenders)]).toEqual([]);
  });

  it('keeps every file on the ordinary-notice list real, so the list cannot grow stale', () => {
    for (const rel of ORDINARY_NOTICES) expect(files.some((f) => f.rel === rel)).toBe(true);
  });

  it('never marks internal alerts as anything but their own kind', () => {
    const alerts = calls.filter((c) => c.rel === 'modules/platform-notifications/platform-notification.service.ts');
    expect(alerts.length).toBeGreaterThan(0);
    for (const alert of alerts) expect(alert.args).toMatch(/kind:\s*'internal'/);
  });
});

describe('direct sendMail calls', () => {
  // `mail` then `.sendMail(`, with any spacing or line break between them (a chained call split over lines counts).
  const DIRECT = /\b(?:mail|this)\s*\.\s*sendMail\s*\(/;

  it('stay inside the mail service and the forwarded copy of a reply', () => {
    const callers = files
      .filter(({ text }) => DIRECT.test(text))
      .map(({ rel }) => rel)
      .filter((rel) => !MAY_CALL_SEND_MAIL.has(rel) && rel !== 'common/integrations/smtp/smtp-client.ts');
    expect(callers).toEqual([]);
  });

  it('are found when the call is split over lines', () => {
    expect(DIRECT.test('await this.mail\n        .sendMail({ to })')).toBe(true);
    expect(DIRECT.test('transport.sendMail({ to })')).toBe(false);
  });
});

describe('the relay log skip flag (outboxLogged)', () => {
  it('appears only in the files whose outbox row records the send', () => {
    const users = files.filter(({ text }) => /\boutboxLogged\b/.test(text)).map(({ rel }) => rel);
    expect(users.filter((rel) => !MAY_SKIP_RELAY_LOG.has(rel))).toEqual([]);
  });

  it('is really used by both outbox writers, so the list cannot grow stale', () => {
    for (const rel of MAY_SKIP_RELAY_LOG) {
      expect(files.find((f) => f.rel === rel)?.text).toMatch(/\boutboxLogged\b/);
    }
  });
});
