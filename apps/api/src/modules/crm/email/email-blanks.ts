/** What an email template can leave open. The program fills it in; staff may change the text before it goes. */
export const EMAIL_BLANKS = ['name', 'company', 'need', 'staff', 'shop'] as const;
export type EmailBlank = (typeof EMAIL_BLANKS)[number];

const BLANK = /\{\{([^{}]{1,40})\}\}/g;

/** The blanks of a text that the program does not know, so a template with a typing mistake is not kept. */
export function unknownBlanks(text: string): string[] {
  const unknown = [...text.matchAll(BLANK)].map((one) => one[1]!.trim()).filter((one) => !(EMAIL_BLANKS as readonly string[]).includes(one.toLowerCase()));
  return [...new Set(unknown)];
}

/** The text with its blanks filled in. One that nothing is known for stays empty, without the space it would leave. */
export function fillBlanks(text: string, values: Record<EmailBlank, string>): string {
  return text.replace(BLANK, (all, typed: string) => values[typed.trim().toLowerCase() as EmailBlank] ?? all).replace(/[^\S\n]+([,.!?])/g, '$1').replace(/[^\S\n]{2,}/g, ' ');
}
