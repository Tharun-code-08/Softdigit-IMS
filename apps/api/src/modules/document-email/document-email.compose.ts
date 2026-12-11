import { BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';
import { EMAIL_COLORS } from '../../common/mail/design/brand';
import { EMAIL_BODY_START } from '../../common/mail/design/layout';
import { escapeHtml } from '../../common/mail/escape-html';
import type { SentVia } from '../email-senders/email-sender.constants';
import type { EmailOverrides } from './document-email.types';
import type { PartyRef } from './document-email.suggestions';

/** To, cc and bcc together: one send never goes to more addresses than this. */
export const MAX_COMPOSE_RECIPIENTS = 10;
export const MAX_COMPOSE_MESSAGE = 5000;

/** What the person changed in the composer. Everything is optional: an empty one is the one-click send. */
export type ComposeInput = {
  to?: string;
  cc?: string[];
  bcc?: string[];
  subject?: string;
  /** A note shown above the standard email. */
  message?: string;
};

/** What a send needs from the caller, beyond the document itself. */
export type DocumentSendOptions = {
  resend?: boolean;
  compose?: ComposeInput;
  /** Return the email as it would go out, without sending or recording anything. */
  draft?: boolean;
};

/** What a document send passes on to the email service: the composer's changes, a draft request, and whose email it is. */
export type SendExtras = { compose?: ComposeInput; draft?: boolean; party?: PartyRef };

export function sendExtras(options: DocumentSendOptions | undefined, party?: PartyRef): SendExtras {
  return { compose: options?.compose, draft: options?.draft, party };
}

/** The error code of the refusal to one-click send to a record with no email: the app opens the composer on it. */
export const EMAIL_RECIPIENT_MISSING = 'EMAIL_RECIPIENT_MISSING';

/**
 * Who a document's email goes to: the address on the customer's or supplier's record. A record with no
 * address does not end the matter: the composer's draft opens with an empty To, and a send that carries an
 * address the person typed goes there (applyCompose checks it). Only the one-click send, with nobody to
 * send to, is refused, in words that say how to type one, and with a code the app opens the composer on.
 * `missing` says what is missing and how to add it to the record.
 */
export function documentRecipient(
  recordEmail: string | null | undefined,
  options: DocumentSendOptions | undefined,
  missing: string,
): string {
  const onRecord = recordEmail?.trim();
  if (onRecord) return onRecord;
  if (options?.draft || options?.compose?.to?.trim()) return '';
  throw new BadRequestException({
    message: `${missing} You can also use "Edit and send" to type an address for this one email.`,
    code: EMAIL_RECIPIENT_MISSING,
  });
}

/** The email as it would go out, for the composer to show and edit. */
export type DocumentEmailDraft = {
  to: string;
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  html: string;
  documentNumber: string;
  /** Addresses on the customer or supplier record, to pick from. */
  suggestions: string[];
  /** Who the recipient sees as the sender. */
  sender: { mode: SentVia; label: string; replyTo: string | null };
  /** Things worth knowing before sending (an address that bounced, ...). */
  warnings: string[];
};

/**
 * One address. The domain's labels cannot contain a dot, so each string has exactly one way to match
 * (a dot-tolerant pattern backtracks badly on a long run of dots: CodeQL js/polynomial-redos).
 */
const ADDRESS = /^[^\s@<>",;]+@[^\s@<>",;.]+(?:\.[^\s@<>",;.]+)+$/;
/** The longest address SMTP allows. */
const MAX_ADDRESS_LENGTH = 254;
const isAddress = (value: string) => value.length <= MAX_ADDRESS_LENGTH && ADDRESS.test(value);

export function normalizeAddress(value: string): string {
  return value.trim().toLowerCase();
}

function uniqueAddresses(list: readonly string[] | undefined, drop: Set<string>): string[] {
  const out: string[] = [];
  for (const raw of list ?? []) {
    const address = normalizeAddress(raw);
    if (!address || drop.has(address) || out.includes(address)) continue;
    out.push(address);
  }
  return out;
}

/** A person's note as a quiet block: their words, escaped, with their line breaks. */
function messageBlock(message: string): string {
  const body = escapeHtml(message).replace(/\r?\n/g, '<br>');
  return (
    `<div style="margin:0 0 20px;padding:12px 16px;background:${EMAIL_COLORS.panel};` +
    `border-left:3px solid ${EMAIL_COLORS.infoBorder};border-radius:4px;">` +
    `<p style="margin:0;font-size:15px;line-height:1.6;color:${EMAIL_COLORS.text};">${body}</p></div>`
  );
}

function putMessageInHtml(html: string, block: string): string {
  if (html.includes(EMAIL_BODY_START)) return html.replace(EMAIL_BODY_START, `${EMAIL_BODY_START}${block}`);
  const body = /<body[^>]*>/i.exec(html);
  if (body) return html.replace(body[0], `${body[0]}${block}`);
  return `${block}${html}`;
}

export type ComposedEmail = {
  recipient: string;
  overrides: EmailOverrides;
  /** True when the person changed anything from the standard email. */
  edited: boolean;
};

/**
 * The standard email with the person's changes on top: another recipient, copies, a subject, a note.
 * The template's own copies stay; the same address is never listed twice, and an address in `to`
 * is not copied again. Refuses more than MAX_COMPOSE_RECIPIENTS addresses. A draft of a document whose
 * record has no email and that nobody has typed one for yet keeps an empty recipient for the composer to
 * fill in; sending never does.
 */
export function applyCompose(args: {
  recipient: string;
  overrides: EmailOverrides;
  compose?: ComposeInput;
  draft?: boolean;
}): ComposedEmail {
  const compose = args.compose;
  const to = normalizeAddress(compose?.to?.trim() ? compose.to : args.recipient);
  const toBeTyped = !to && args.draft === true;
  if (!to && !toBeTyped) throw new BadRequestException('Enter who this email should go to.');
  if (to && !isAddress(to)) throw new BadRequestException(`"${to}" is not a valid email address.`);

  const taken = new Set(to ? [to] : []);
  const cc = uniqueAddresses([...(args.overrides.cc ?? []), ...(compose?.cc ?? [])], taken);
  cc.forEach((a) => taken.add(a));
  const bcc = uniqueAddresses([...(args.overrides.bcc ?? []), ...(compose?.bcc ?? [])], taken);
  for (const address of [...cc, ...bcc]) {
    if (!isAddress(address)) throw new BadRequestException(`"${address}" is not a valid email address.`);
  }
  if ((to ? 1 : 0) + cc.length + bcc.length > MAX_COMPOSE_RECIPIENTS) {
    throw new BadRequestException(`An email can go to at most ${MAX_COMPOSE_RECIPIENTS} addresses in total.`);
  }

  const subject = compose?.subject?.trim() || args.overrides.subject;
  if (/[\r\n]/.test(subject)) throw new BadRequestException('The subject must be on one line.');

  const message = compose?.message?.trim();
  if (message && message.length > MAX_COMPOSE_MESSAGE) {
    throw new BadRequestException(`The message can be at most ${MAX_COMPOSE_MESSAGE} characters.`);
  }

  const overrides: EmailOverrides = {
    subject,
    text: message ? `${message}\n\n${args.overrides.text}` : args.overrides.text,
    html: message ? putMessageInHtml(args.overrides.html, messageBlock(message)) : args.overrides.html,
    ...(cc.length ? { cc } : {}),
    ...(bcc.length ? { bcc } : {}),
  };
  const edited = Boolean(
    message ||
      (compose?.subject?.trim() && compose.subject.trim() !== args.overrides.subject) ||
      to !== normalizeAddress(args.recipient) ||
      (compose?.cc?.length ?? 0) > 0 ||
      (compose?.bcc?.length ?? 0) > 0,
  );
  return { recipient: to, overrides, edited };
}

/**
 * One value for "this exact email to these exact addresses". A second manual send within the duplicate
 * window is the same send only when this matches, so a changed note or copy is never swallowed.
 */
export function emailFingerprint(recipient: string, overrides: EmailOverrides): string {
  return createHash('sha1')
    .update(JSON.stringify([recipient, overrides.cc ?? [], overrides.bcc ?? [], overrides.subject, overrides.text]))
    .digest('hex');
}
