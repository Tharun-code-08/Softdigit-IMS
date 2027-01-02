import { BadRequestException } from '@nestjs/common';
import { isOlderVersion, isReadableVersion } from '../../common/auth/app-version';

/** The sections of the phone app that the Control Center can switch off. The phone app knows these keys. */
export const PHONE_SECTIONS = [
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
export type PhoneSection = (typeof PHONE_SECTIONS)[number];

/** The sections that are off: for every build (`below: null`), or for builds older than `below`. */
export type PhoneSwitches = Partial<Record<PhoneSection, { below: string | null }>>;
export type PhoneSwitchRow = { section: PhoneSection; below: string | null };

const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

/** Reads the stored switches leniently: unknown sections and unreadable entries switch nothing off. */
export function parsePhoneSwitches(value: unknown): PhoneSwitches {
  const stored = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const switches: PhoneSwitches = {};
  for (const section of PHONE_SECTIONS) {
    const entry = stored[section];
    if (!entry || typeof entry !== 'object') continue;
    const { below } = entry as { below?: unknown };
    if (below === null || below === undefined) switches[section] = { below: null };
    else if (typeof below === 'string' && VERSION.test(below)) switches[section] = { below };
  }
  return switches;
}

/** What an admin sends: one row for each section to switch off; a section left out is on. */
export function validatePhoneSwitches(rows: readonly { section: string; below?: string | null }[]): PhoneSwitches {
  const problems: string[] = [];
  const switches: PhoneSwitches = {};
  for (const { section, below } of rows) {
    const known = PHONE_SECTIONS.find((key) => key === section);
    if (!known) problems.push(`${section}: not a section of the phone app.`);
    else if (switches[known]) problems.push(`${section}: named twice.`);
    else if (below && !VERSION.test(below)) problems.push(`${section}: a version like 2.4.0, or empty for every version.`);
    else switches[known] = { below: below || null };
  }
  if (problems.length) throw new BadRequestException({ code: 'PHONE_SWITCHES_INVALID', message: 'The phone app switches are not valid.', details: problems });
  return switches;
}

export function phoneSwitchRows(switches: PhoneSwitches): PhoneSwitchRow[] {
  return PHONE_SECTIONS.flatMap((section) => {
    const rule = switches[section];
    return rule ? [{ section, below: rule.below }] : [];
  });
}

/** The sections switched off for one build, in a fixed order. A version that cannot be read counts as older than any. */
export function phoneOffFor(switches: PhoneSwitches, version: string | null): PhoneSection[] {
  return phoneSwitchRows(switches)
    .filter(({ below }) => below === null || !isReadableVersion(version) || isOlderVersion(version, below))
    .map(({ section }) => section);
}
