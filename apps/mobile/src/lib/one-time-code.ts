import { describeError, refusalDetails } from '@/lib/errors';

/**
 * A 6-digit code, sent to the person's mobile or read from their authenticator app: how they can get one, what the page asks,
 * when the next one can be sent, and what a refusal means. Used by two-step verification (components/two-step) and by the
 * code of HR (lib/hr/code-form). Pure rules, tested in one-time-code.test.ts and hr/code-form.test.ts.
 */
export type CodeMethod = 'totp' | 'sms';
export type CodeChannel = 'sms' | 'whatsapp';
/** How a person can get a code, as the server says it. */
export type CodeWays = {
  /** The way asked for first. */
  method: CodeMethod | null;
  mobile: boolean;
  app: boolean;
  /** Masked. */
  phone: string | null;
  channels: Record<CodeChannel, boolean>;
};

export const CODE_WORDS = {
  send: 'Send the code',
  sendAgain: 'Send a new code',
  hasCode: 'I already have a code',
  bySms: 'Send a text message instead',
  byWhatsApp: 'Send it on WhatsApp',
  useApp: 'Use the authenticator app',
  useMobile: 'Get the code on my mobile',
  tooOften: 'That was too often in a short time. Wait a minute, then try again.',
  failed: 'That did not work. Try again.',
};

/** How long the server lets nobody ask for another code by the same way. */
const RESEND_MS = 60_000;

export const viaWords = (channel: CodeChannel) => (channel === 'whatsapp' ? 'on WhatsApp' : 'by text message');

/** The way the person confirms a sign-in, else the one they have. */
export const firstMethod = ({ method, app }: Pick<CodeWays, 'method' | 'app'>): CodeMethod => method ?? (app ? 'totp' : 'sms');
/** Null while the server can send no codes at all. */
export const firstChannel = ({ channels: { sms, whatsapp } }: Pick<CodeWays, 'channels'>): CodeChannel | null => (sms ? 'sms' : whatsapp ? 'whatsapp' : null);

/** `hasCode`: one that was sent before this window was open. */
export type CodeWay = { method: CodeMethod; sent: { phone: string; channel: CodeChannel } | null; hasCode: boolean };
/** A code for the mobile has to be sent before there is anything to type. */
export const mayType = ({ method, sent, hasCode }: CodeWay) => method === 'totp' || sent !== null || hasCode;

export const sentText = ({ phone, channel }: { phone: string; channel: CodeChannel }) => `We sent a 6-digit code ${viaWords(channel)} to ${phone}.`;

export function codeQuestion({ method, sent, hasCode }: CodeWay, ways: CodeWays): string {
  const phone = ways.phone ?? 'your mobile';
  if (method === 'totp') return 'Open your authenticator app and type the 6-digit code it shows now.';
  if (sent) return sentText(sent);
  if (hasCode) return `Type the 6-digit code we sent to ${phone}.`;
  if (firstChannel(ways)) return `We send a 6-digit code to ${phone}.`;
  return `We cannot send codes right now. ${ways.app ? 'Use your authenticator app.' : 'Try again later.'}`;
}

/** `waitUntil`: when the next code can be sent. `lockedUntil`: when the login opens again. Both are instants, so that time away from the app counts. */
export type CodeProblem = { text: string; waitUntil: number | null; lockedUntil: number | null };
export const NO_CODE_PROBLEM: CodeProblem = { text: '', waitUntil: null, lockedUntil: null };

export const sentJustNow = (now: number) => now + RESEND_MS;

/** `waitUntil` before the refusal: it stays, unless the code that was sent is of no use any more. */
export function codeProblem(error: unknown, { now, waitUntil }: { now: number; waitUntil: number | null }): CodeProblem {
  const { code, status, message } = describeError(error, CODE_WORDS.failed);
  const seconds = refusalDetails(error).retryAfterSeconds;
  const until = typeof seconds === 'number' && seconds > 0 ? now + seconds * 1000 : null;
  if (code === 'LOGIN_LOCKED') return { text: message, waitUntil: null, lockedUntil: until };
  if (code === 'CODE_LIMIT') return { text: message, waitUntil: until ?? waitUntil, lockedUntil: null };
  const hasEnded = code === 'CODE_ENDED' || code === 'CODE_TRIES_USED';
  return { text: status === 429 ? CODE_WORDS.tooOften : message, waitUntil: hasEnded ? null : waitUntil, lockedUntil: null };
}

/** When the next code can be sent by each way. The server counts them apart, so a code on WhatsApp goes straight after a text message. */
export type CodeWaits = Record<CodeChannel, number | null>;
export const NO_WAITS: CodeWaits = { sms: null, whatsapp: null };

/** `channel`: the way the refused request was to send a code. Without it a typed code was refused; for one that has ended the next goes at once. */
export function waitsAfter(waits: CodeWaits, error: unknown, now: number, channel?: CodeChannel): CodeWaits {
  if (channel) return { ...waits, [channel]: codeProblem(error, { now, waitUntil: waits[channel] }).waitUntil };
  return codeProblem(error, { now, waitUntil: now }).waitUntil === null ? NO_WAITS : waits;
}

/** The end of the longest wait. */
export const lastWait = ({ sms, whatsapp }: CodeWaits): number | null => (sms === null && whatsapp === null ? null : Math.max(sms ?? 0, whatsapp ?? 0));

export const secondsLeft = (until: number | null, now: number) => (until === null ? 0 : Math.max(0, Math.ceil((until - now) / 1000)));

/** "Send a new code in 45 s", or in minutes when the server asks for a longer wait. */
export function sendAgainText(seconds: number): string {
  if (seconds <= 0) return CODE_WORDS.sendAgain;
  return `${CODE_WORDS.sendAgain} in ${seconds > 90 ? `${Math.ceil(seconds / 60)} min` : `${seconds} s`}`;
}
