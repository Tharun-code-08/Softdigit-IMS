/**
 * Sections of the phone app the office can switch off without a new build. The server names the
 * ones that are off in `phoneOff` (`GET /me/config`, and the public `GET /app/minimum-version` for
 * sign-up, before anyone is signed in). Pure rules, tested in phone-switches.test.ts.
 */
export const PHONE_SWITCHES = [
  'pos',
  'customer-returns',
  'quotations',
  'supplier-returns',
  'eway-bills',
  'money-approvals',
  'assistant',
  'assistant-lists',
  'assistant-photos',
  'assistant-voice',
  'sign-up',
  'hr',
] as const;

export type PhoneSwitch = (typeof PHONE_SWITCHES)[number];

/** The known keys of a `phoneOff` answer; a missing or unreadable one switches nothing off. */
export function parsePhoneOff(value: unknown): PhoneSwitch[] {
  if (!Array.isArray(value)) return [];
  return PHONE_SWITCHES.filter((key) => value.includes(key));
}

/** With Ask AI off, its drafts from lists and photos are off too. */
export function isSwitchedOff(off: readonly string[], section: PhoneSwitch): boolean {
  return off.includes(section) || (off.includes('assistant') && section.startsWith('assistant-'));
}
