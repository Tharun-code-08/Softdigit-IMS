/**
 * What may leave the phone in a crash report: the kind of error, where in the code it happened,
 * the app version and the device model. No names, document numbers, request bodies, tokens or
 * console text. Pure rules, tested in crash-scrub.test.ts.
 */

const LEFT_OUT = '(message left out)';

/** Errors the JavaScript engine raises itself; their words are about code, not about data. */
const ENGINE_ERRORS = new Set(['TypeError', 'ReferenceError', 'RangeError']);

/**
 * An answer of the server that is not the one this app was built for (lib/answer-check): "invoice.one: items.gstRate expected amount, got missing".
 * Names of the code and fixed words in this one order, and not a digit: whatever looks otherwise is left out like every other message.
 */
const MISMATCH = /^[A-Za-z]+(\.[A-Za-z]+)*: [A-Za-z]+(\.[A-Za-z]+)* expected (amount|amounts|boolean|date|list|number|object|modules|text), got (boolean|list|missing|null|number|object|text)$/;

/** Takes out what could identify someone or something from a line of text. */
export function scrubText(text: string): string {
  return (
    text
      // Addresses and e-mail.
      .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[address]')
      .replace(/[^\s@'"()]+@[^\s@'"()]+\.[a-z]{2,}/gi, '[email]')
      // Tokens and ids: long unbroken runs of letters and digits.
      .replace(/\b[A-Za-z0-9_-]{16,}(\.[A-Za-z0-9_-]+)*/g, '[id]')
      // Quoted words, unless they are a plain name from the code. Quotes are taken in pairs, so one
      // kept name cannot open the way for the next quoted words.
      .replace(/(["'`])((?:(?!\1)[^\n])*)\1/g, (whole: string, quote: string, inner: string) =>
        /^[A-Za-z_$][\w$]{0,39}$/.test(inner) ? whole : `${quote}[text]${quote}`,
      )
      // Numbers: amounts, phone numbers, document numbers.
      .replace(/\d+/g, '#')
      .slice(0, 300)
  );
}

/** The message a report carries for an error of this kind. */
export function safeMessage(type: string | undefined, message: string | undefined): string {
  if (!message) return '';
  if (type === 'AnswerMismatch' && message.length <= 200 && MISMATCH.test(message)) return message;
  return type && ENGINE_ERRORS.has(type) ? scrubText(message.split('\n')[0]) : LEFT_OUT;
}

/** The lines of a stack that say where in the code; the lines before them repeat the message. */
export function safeStack(type: string, stack: string | undefined): string {
  const frames = (stack ?? '').split('\n').filter((line) => /^\s+at /.test(line));
  return [type, ...frames].join('\n');
}

/** A copy of an error that is safe to hand to the crash service. */
export function safeError(error: unknown): Error {
  const source = error instanceof Error ? error : undefined;
  const type = source?.name || 'Error';
  const copy = new Error(source ? safeMessage(type, source.message) : LEFT_OUT);
  copy.name = type;
  copy.stack = safeStack(type, source?.stack);
  return copy;
}

type Frame = { vars?: unknown };
type EventLike = {
  message?: unknown;
  logentry?: unknown;
  request?: unknown;
  user?: unknown;
  extra?: unknown;
  breadcrumbs?: unknown;
  server_name?: unknown;
  transaction?: unknown;
  exception?: { values?: Array<{ type?: string; value?: string; stacktrace?: { frames?: Frame[] } }> };
  contexts?: Record<string, unknown>;
};

/** The last look at every report made in JavaScript before it is sent. Native crashes do not come here. */
export function scrubEvent<T extends object>(event: T): T {
  const report = event as EventLike;
  delete report.message;
  delete report.logentry;
  delete report.request;
  delete report.user;
  delete report.extra;
  delete report.breadcrumbs;
  delete report.server_name;
  delete report.transaction;
  for (const value of report.exception?.values ?? []) {
    value.value = safeMessage(value.type, value.value);
    for (const frame of value.stacktrace?.frames ?? []) delete frame.vars;
  }
  // The phone's name is often the person's ("Ravi's phone").
  const device = report.contexts?.device as Record<string, unknown> | undefined;
  if (device) {
    delete device.name;
    delete device.id;
  }
  return event;
}
