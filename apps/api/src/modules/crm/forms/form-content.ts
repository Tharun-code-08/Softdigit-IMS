import { z } from 'zod';
import { toE164 } from '../../../common/otp/phone';

/**
 * What a form says and asks. The company writes every word, so a form can be in any language: one form per language.
 * A version is never changed, so what a visitor agreed to is the text they saw.
 */
const line = (most: number) => z.string().trim().min(1).max(most);
/** `showIf`: asked only when an earlier question, one with choices and no condition of its own, was answered with `is`. */
const question = z.strictObject({ label: line(120), choices: z.array(line(60)).max(20).default([]), required: z.boolean().default(false), showIf: z.strictObject({ question: z.number().int().min(0).max(9), is: line(60) }).optional() });
/** One tick for one channel and purpose. Never ticked by the form. */
const tick = z.strictObject({ channel: z.enum(['WHATSAPP', 'PHONE', 'EMAIL', 'SMS']), purpose: z.enum(['PROMOTION', 'SERVICE']), text: line(300) });

export const formContentSchema = z
  .strictObject({
    language: z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/).default('en'),
    title: line(120),
    intro: z.string().trim().max(600).default(''),
    button: line(40).default('Send'),
    thanks: line(600).default('Thank you. We will be in touch soon.'),
    labels: z
      .strictObject({
        name: line(60).default('Your name'),
        phone: line(60).default('Phone number'),
        email: line(60).default('Email'),
        city: line(60).default('City'),
        message: line(60).default('What do you need?'),
        files: line(120).default('Photos or a PDF (optional)'),
      })
      .prefault({}),
    askEmail: z.boolean().default(true),
    askCity: z.boolean().default(false),
    askMessage: z.boolean().default(true),
    askFiles: z.boolean().default(false),
    questions: z.array(question).max(10).default([]),
    ticks: z.array(tick).max(6).default([]),
  })
  .refine((content) => new Set(content.ticks.map((one) => `${one.channel}:${one.purpose}`)).size === content.ticks.length, { path: ['ticks'], message: 'One tick for each channel and purpose' })
  .superRefine(({ questions }, ctx) => {
    questions.forEach((one, i) => {
      if (!one.showIf) return;
      const on = one.showIf.question < i ? questions[one.showIf.question] : undefined;
      if (!on || on.showIf || !on.choices.includes(one.showIf.is)) ctx.addIssue({ code: 'custom', path: ['questions', i], message: `"${one.label}" can only depend on an answer to choose from, of a question above it that is always asked` });
    });
  });

export type FormContent = z.infer<typeof formContentSchema>;

/** Whether a question is asked, given what was sent. */
export const isAsked = (question: FormContent['questions'][number], sent: Record<string, unknown>): boolean => !question.showIf || typedText(sent[`q${question.showIf.question}`], 300) === question.showIf.is;

/** What somebody typed or another system sent, ready to be kept. */
export type Typed = {
  name: string;
  phone: string | null;
  email: string | null;
  city: string | null;
  message: string | null;
  answers: { question: string; answer: string }[];
  campaign: string | null;
  ticks: FormContent['ticks'];
  /** The version of the form's texts the ticks were given to. */
  textVersion: number | null;
  /** Files that were sent and could not be kept. */
  filesLost?: number;
  /** A lead of a Facebook or Instagram form: the Page it came in on, and which of the two it was. */
  metaPage?: string;
  platform?: 'facebook' | 'instagram';
  /** Only Meta's notice is here; the lead itself is still to be asked for. */
  unread?: boolean;
  /** An enquiry of a marketplace (#1174): which one, what was asked for, and when. The group of products is for rules and reports. */
  marketplace?: string;
  product?: string | null;
  productGroup?: string | null;
  askedAt?: string | null;
};

// The database refuses a nul character, and other control characters have no place in a name or a sentence.
const printable = (value: string) => value.replace(/(?![\t\n\r])\p{Cc}/gu, '');
// Cutting can leave half of an emoji, which the database refuses; with the u flag only such halves match.
const whole = (value: string) => value.replace(/[\uD800-\uDFFF]/gu, '');
export const typedText = (value: unknown, most: number): string | null => (typeof value === 'string' ? whole(printable(value).trim().slice(0, most)) || null : null);
export const typedPhone = (value: unknown): string | null => {
  const text = typedText(value, 30);
  return text ? toE164(text) : null;
};
export const typedEmail = (value: unknown): string | null => {
  const text = typedText(value, 254)?.toLowerCase();
  return text && /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(text) ? text : null;
};
