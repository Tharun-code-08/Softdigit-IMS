import { describeError, refusalDetails } from '@/lib/errors';
import { companyToday, timeOn } from '@/lib/hr/clock';
import type { HrCodeChannel, HrCodeMethod, HrTwoStep } from '@/lib/hr/hr-door';

/** The window that asks for the 6-digit code: its words, and what a refusal means for it. The website's features/hr/door/CodeForm and HrDoor. */
export const CODE_TEXT = {
  title: 'Type your code',
  subtitle: 'This step needs a new code. After it, the step goes on by itself.',
  submit: 'Go on',
  cancel: 'Cancel',
  send: 'Send the code',
  sendAgain: 'Send a new code',
  hasCode: 'I already have a code',
  bySms: 'Send a text message instead',
  byWhatsApp: 'Send it on WhatsApp',
  useApp: 'Use the authenticator app',
  useMobile: 'Get the code on my mobile',
  lockedTitle: 'Your login is locked for a while',
  tooOften: 'That was too often in a short time. Wait a minute, then try again.',
  failed: 'That did not work. Try again.',
};

/** How long the server lets nobody ask for another code by the same way. */
const RESEND_MS = 60_000;

const viaWords = (channel: HrCodeChannel) => (channel === 'whatsapp' ? 'on WhatsApp' : 'by text message');

/** The way the person confirms a sign-in, else the one they have. */
export const firstMethod = ({ method, app }: Pick<HrTwoStep, 'method' | 'app'>): HrCodeMethod => method ?? (app ? 'totp' : 'sms');
/** Null while the server can send no codes at all. */
export const firstChannel = ({ channels: { sms, whatsapp } }: Pick<HrTwoStep, 'channels'>): HrCodeChannel | null => (sms ? 'sms' : whatsapp ? 'whatsapp' : null);

/** `hasCode`: one that was sent before this window was open. */
export type CodeWay = { method: HrCodeMethod; sent: { phone: string; channel: HrCodeChannel } | null; hasCode: boolean };
/** A code for the mobile has to be sent before there is anything to type. */
export const mayType = ({ method, sent, hasCode }: CodeWay) => method === 'totp' || sent !== null || hasCode;

export function codeQuestion({ method, sent, hasCode }: CodeWay, twoStep: HrTwoStep): string {
  const phone = twoStep.phone ?? 'your mobile';
  if (method === 'totp') return 'Open your authenticator app and type the 6-digit code it shows now.';
  if (sent) return `We sent a 6-digit code ${viaWords(sent.channel)} to ${sent.phone}.`;
  if (hasCode) return `Type the 6-digit code we sent to ${phone}.`;
  if (firstChannel(twoStep)) return `We send a 6-digit code to ${phone}.`;
  return `We cannot send codes right now. ${twoStep.app ? 'Use your authenticator app.' : 'Try again later.'}`;
}

/** `waitUntil`: when the next code can be sent. `lockedUntil`: when the login opens again. Both are instants, so that time away from the app counts. */
export type CodeProblem = { text: string; waitUntil: number | null; lockedUntil: number | null };
export const NO_CODE_PROBLEM: CodeProblem = { text: '', waitUntil: null, lockedUntil: null };

export const sentJustNow = (now: number) => now + RESEND_MS;

/** `waitUntil` before the refusal: it stays, unless the code that was sent is of no use any more. */
export function codeProblem(error: unknown, { now, waitUntil }: { now: number; waitUntil: number | null }): CodeProblem {
  const { code, status, message } = describeError(error, CODE_TEXT.failed);
  const seconds = refusalDetails(error).retryAfterSeconds;
  const until = typeof seconds === 'number' && seconds > 0 ? now + seconds * 1000 : null;
  if (code === 'LOGIN_LOCKED') return { text: message, waitUntil: null, lockedUntil: until };
  if (code === 'CODE_LIMIT') return { text: message, waitUntil: until ?? waitUntil, lockedUntil: null };
  const hasEnded = code === 'CODE_ENDED' || code === 'CODE_TRIES_USED';
  return { text: status === 429 ? CODE_TEXT.tooOften : message, waitUntil: hasEnded ? null : waitUntil, lockedUntil: null };
}

export const secondsLeft = (until: number | null, now: number) => (until === null ? 0 : Math.max(0, Math.ceil((until - now) / 1000)));

/** "Send a new code in 45 s", or in minutes when the server asks for a longer wait. */
export function sendAgainText(seconds: number): string {
  if (seconds <= 0) return CODE_TEXT.sendAgain;
  return `${CODE_TEXT.sendAgain} in ${seconds > 90 ? `${Math.ceil(seconds / 60)} min` : `${seconds} s`}`;
}

export const lockedText = (until: number, now: number) => `There were too many wrong codes. Try again after ${timeOn(companyToday(new Date(now)), new Date(until).toISOString())}.`;
