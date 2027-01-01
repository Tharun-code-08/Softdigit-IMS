/**
 * Turns any failed request, or any error of the app's own, into words a person can act on, with the
 * message for each field the server named. No status code and no library message ever reaches the
 * screen. Pure rules, tested in errors.test.ts.
 */
import { planRefusalMessage } from '@/lib/plan-wording';

/** Messages by field path, as the server names them: "method", "items.0.quantity". */
export type FieldErrors = Record<string, string>;

export type Refusal = {
  /** Safe to show as it is (a server fault already carries its reference). */
  message: string;
  status?: number;
  code?: string;
  fields: FieldErrors;
  /** The id to quote to support, for a fault on the server's side. */
  reference?: string;
  /** No answer came back: the request may or may not have reached the server. */
  noAnswer: boolean;
};

/** An error thrown before anything left the phone, so nothing can have been saved. */
export class NotSentError extends Error {
  readonly notSent = true;
}

export const DEFAULT_WORDS = 'Something went wrong. Please try again.';
export const NO_SIGNAL_WORDS = 'Cannot reach the server. Check your internet connection and try again.';
export const SLOW_WORDS = 'The server took too long to answer. Check your connection and try again.';
export const SERVER_FAULT_WORDS = 'Something went wrong on our side. Please try again.';

/** Bare words that servers, proxies and libraries answer with, which say nothing to a person. */
const BARE =
  /^(internal server error|bad gateway|service unavailable|gateway time-?out|unauthorized|forbidden( resource)?|not found|bad request|validation failed|conflict|payload too large|request entity too large|too many requests|request aborted|canceled)\.?$/i;
const TECHNICAL = /status code \d{3}|^timeout of \d+ ?ms|^network error$|ThrottlerException|^cannot (get|post|put|patch|delete) \/|ECONN|ENOTFOUND|ETIMEDOUT|<html|<!doctype/i;

const PROGRAMMING = new Set(['TypeError', 'ReferenceError', 'SyntaxError', 'RangeError']);

/** Refusals about fields a company set up: the form may have no input for them, so the sentence names them. */
const NAMED_IN_WORDS = new Set(['MANDATORY_FIELDS_MISSING', 'CUSTOM_FIELDS_INVALID']);

type ErrorLike = {
  name?: unknown;
  message?: unknown;
  code?: unknown;
  isAxiosError?: unknown;
  request?: unknown;
  response?: { status?: number; data?: unknown; headers?: Record<string, unknown> };
};

type Body = { code?: unknown; message?: unknown; details?: unknown; requestId?: unknown };

/** A file download answers its refusal as bytes: the same JSON, read as UTF-8. It can name everybody of a bank file, who are up to 2,000. What is larger is a file. */
function textFromBytes(data: ArrayBuffer): string {
  if (data.byteLength > 1_000_000) return '';
  try {
    return decodeURIComponent(Array.from(new Uint8Array(data), (b) => `%${b.toString(16).padStart(2, '0')}`).join(''));
  } catch {
    return '';
  }
}

/** The body of an answer as the server wrote it, also when it came as bytes or as text. What is no JSON stays as it is. */
export function readableBody(data: unknown): unknown {
  const value = data instanceof ArrayBuffer ? textFromBytes(data) : data;
  if (typeof value !== 'string' || !value.trim().startsWith('{')) return data;
  try {
    return JSON.parse(value);
  } catch {
    return data;
  }
}

function bodyOf(data: unknown): Body {
  const value = readableBody(data);
  if (!value || typeof value !== 'object') return {};
  const outer = value as Body & { error?: unknown };
  return outer.error && typeof outer.error === 'object' ? (outer.error as Body) : outer;
}

function textOf(message: unknown): string {
  if (Array.isArray(message)) return message.filter((m) => typeof m === 'string').join('. ');
  return typeof message === 'string' ? message.trim() : '';
}

/** "items[0].quantity" and "items.0.quantity" are the same field. */
const normalPath = (path: string) => path.replace(/\[(\d+)\]/g, '.$1');

function fieldsOf(details: unknown): FieldErrors {
  const fields: FieldErrors = {};
  if (!Array.isArray(details)) return fields;
  for (const entry of details) {
    const { path, field, message } = (entry ?? {}) as { path?: unknown; field?: unknown; message?: unknown };
    const name = typeof path === 'string' ? path : typeof field === 'string' ? field : '';
    const said = textOf(message);
    if (name && said && !(normalPath(name) in fields)) fields[normalPath(name)] = said;
  }
  return fields;
}

function statusWords(status: number | undefined): string {
  if (status === undefined) return DEFAULT_WORDS;
  if (status >= 500) return SERVER_FAULT_WORDS;
  if (status === 400 || status === 422) return 'The server did not accept this. Check what you entered and try again.';
  if (status === 401) return 'Your sign-in has ended. Sign in again.';
  if (status === 403) return 'You are not allowed to do this.';
  if (status === 404) return 'Not found. It may have been deleted.';
  if (status === 408) return SLOW_WORDS;
  if (status === 409) return 'This was changed while you were working on it. Refresh and try again.';
  if (status === 413) return 'That file is too large.';
  if (status === 426) return 'Update the app to continue.';
  return DEFAULT_WORDS;
}

/** How long the server asks to wait after "too many requests", in seconds. */
export function waitSeconds(headers: Record<string, unknown> | undefined): number | null {
  for (const name of ['retry-after', 'retry-after-global', 'retry-after-auth']) {
    const value = Number(headers?.[name]);
    if (Number.isFinite(value) && value > 0) return Math.ceil(value);
  }
  return null;
}

function isTransportError(e: ErrorLike): boolean {
  const message = typeof e.message === 'string' ? e.message : '';
  return e.isAxiosError === true || !!e.request || e.code === 'ERR_NETWORK' || e.code === 'ECONNABORTED' || message === 'Network Error';
}

/** The words of an error that never got an answer, or was thrown by the app itself. */
function ownWords(e: ErrorLike, fallback: string): { message: string; noAnswer: boolean } {
  const message = typeof e.message === 'string' ? e.message.trim() : '';
  const timedOut = e.code === 'ECONNABORTED' || e.code === 'ETIMEDOUT' || /^timeout of \d+/i.test(message);
  if (isTransportError(e)) return { message: timedOut ? SLOW_WORDS : NO_SIGNAL_WORDS, noAnswer: true };
  // A library's words kept as text (a queued document's last error) are translated, never repeated.
  if (timedOut) return { message: SLOW_WORDS, noAnswer: false };
  if (/status code 5\d\d/i.test(message)) return { message: SERVER_FAULT_WORDS, noAnswer: false };
  const usable = message && !PROGRAMMING.has(String(e.name)) && !TECHNICAL.test(message) && !BARE.test(message);
  return { message: usable ? message : fallback, noAnswer: false };
}

export function describeError(error: unknown, fallback: string = DEFAULT_WORDS): Refusal {
  if (!error || typeof error !== 'object') return { message: fallback, fields: {}, noAnswer: false };
  const e = error as ErrorLike;
  if (!e.response) return { ...ownWords(e, fallback), fields: {} };

  const { status, data, headers } = e.response;
  const body = bodyOf(data);
  const code = typeof body.code === 'string' ? body.code : undefined;
  const fields = fieldsOf(body.details);
  const base = { status, code, fields, noAnswer: false };

  const said = textOf(body.message);
  const plain = said && !TECHNICAL.test(said) && !BARE.test(said) ? said : '';

  if (status === 429) {
    const wait = waitSeconds(headers);
    return { ...base, message: plain || (wait ? `Too many tries. Try again in ${wait} seconds.` : 'Too many tries. Wait a moment and try again.') };
  }

  // A refusal about the plan is said in the phone's own words, not the website's ask to upgrade.
  const plan = planRefusalMessage(body);
  if (plan) return { ...base, message: plan };

  const named = Object.values(fields).slice(0, 3).join('. ');
  let message = plain || named || statusWords(status);
  if (plain && code && NAMED_IN_WORDS.has(code)) {
    const missing = Object.values(fields).filter((m) => !plain.includes(m)).slice(0, 3);
    if (missing.length) message = `${plain}${/[.:!?]$/.test(plain) ? '' : ':'} ${missing.join('; ')}`;
  }

  const reference = status !== undefined && status >= 500 && typeof body.requestId === 'string' && body.requestId ? body.requestId : undefined;
  if (reference) message = `${message} Reference: ${reference}`;
  return { ...base, message, ...(reference ? { reference } : {}) };
}

/** What a refusal says beside its words, such as the one field that is wrong, or how long to wait. */
export function refusalDetails(error: unknown): Record<string, unknown> {
  const { details } = bodyOf((error as ErrorLike | null | undefined)?.response?.data);
  return details && typeof details === 'object' && !Array.isArray(details) ? (details as Record<string, unknown>) : {};
}

/** What the server itself said about a refusal; undefined when it gave no answer or only bare words. */
export function serverWords(error: unknown): string | undefined {
  const response = (error as ErrorLike | null | undefined)?.response;
  if (!response) return undefined;
  const body = bodyOf(response.data);
  const said = textOf(body.message);
  const plain = !!said && !TECHNICAL.test(said) && !BARE.test(said);
  if (!plain && !planRefusalMessage(body) && Object.keys(fieldsOf(body.details)).length === 0) return undefined;
  return describeError(error).message;
}

/** The messages of the fields under one row or group: ("items.0") gives { quantity: "..." }. */
export function fieldsUnder(fields: FieldErrors, prefix: string): FieldErrors {
  const out: FieldErrors = {};
  for (const [path, message] of Object.entries(fields)) {
    if (path.startsWith(`${prefix}.`)) out[path.slice(prefix.length + 1)] = message;
  }
  return out;
}

/** Puts the server's field names into a form's own: { "plants.0.openingStock": "openingStock" }. */
export function renameFields(fields: FieldErrors, names: Record<string, string>): FieldErrors {
  return Object.fromEntries(Object.entries(fields).map(([path, message]) => [names[path] ?? path, message]));
}

/** The named fields a screen has no input for: they are shown together near the button. */
export function otherFields(fields: FieldErrors, shown: readonly string[]): string[] {
  return Object.entries(fields)
    .filter(([path]) => !shown.includes(path))
    .map(([, message]) => message);
}
