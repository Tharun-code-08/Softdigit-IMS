import { formatDay } from '@/lib/hr/dates';
import type { StatusName } from '@/lib/hr/status-words';

/** What one person answered to the privacy notice, and what they signed on paper. The website's features/hr/notice, NoticeAnswers and PaperDialog. */

/** Days are YYYY-MM-DD. */
export type NoticePerson = {
  employeeId: string;
  name: string;
  /** The answer to the version in force. */
  answer: 'READ' | 'NOT_AGREED' | null;
  /** The version of the last answer, which can be an older one. */
  version: number | null;
  at: string | null;
  how: 'APP' | 'PAPER' | null;
  bank: 'YES' | 'NO' | null;
  /** Whether any bank detail is saved. An older server leaves it out. */
  hasAccount?: boolean;
};
/** One version, without its text. */
export type NoticeVersion = { id: string; version: number; from: string };

const ANSWER_STATUS = { READ: 'read', NOT_AGREED: 'not-agreed' } as const satisfies Record<string, StatusName>;
const BANK_STATUS = { YES: 'bank-yes', NO: 'bank-no' } as const satisfies Record<string, StatusName>;
type Shown = { status: StatusName; text: string | null; next: string | null };

/** `text`: which version they answered last. `next`: what HR does about it. */
export const noticeAnswer = ({ answer, version, at, how }: NoticePerson): Shown => ({
  status: answer ? ANSWER_STATUS[answer] : 'not-read',
  text: version && at ? `Version ${version}, ${formatDay(at)}, ${how === 'PAPER' ? 'on paper' : 'in the app'}` : 'No version so far',
  next: answer === 'NOT_AGREED' ? 'Talk to this person, then mark their days yourself.' : null,
});
export const bankAnswer = ({ bank, hasAccount }: NoticePerson): Shown => ({
  status: bank ? BANK_STATUS[bank] : 'bank-open',
  text: null,
  next: bank === 'NO' && hasAccount !== false ? 'Empty the account, or get a new yes on paper.' : null,
});

/** The one that holds today, of versions that come newest first. */
export const versionOf = (versions: readonly NoticeVersion[], today: string) => versions.find(({ from }) => from <= today);
export const versionLabel = ({ version, from }: NoticeVersion) => `Version ${version}, from ${formatDay(from)}`;

export const PAPER_BANK = [
  { value: 'NONE', label: 'Not on this paper' },
  { value: 'YES', label: 'Yes, the account may be used' },
  { value: 'NO', label: 'No' },
] as const;
export type PaperForm = { noticeId: string; signedOn: string; notice: boolean; bank: (typeof PAPER_BANK)[number]['value'] };
export const paperFormOf = (versions: readonly NoticeVersion[], today: string): PaperForm => ({ noticeId: (versionOf(versions, today) ?? versions[0])?.id ?? '', signedOn: today, notice: true, bank: 'NONE' });

export const NOTHING_SIGNED = 'Tick the notice, or choose the answer for the bank account.';
export function paperProblems({ signedOn, notice, bank }: PaperForm, today: string): Record<string, string> {
  const day = !signedOn ? 'Choose the day on the paper.' : signedOn > today ? 'Choose today or an earlier day.' : '';
  return { ...(day ? { signedOn: day } : {}), ...(!notice && bank === 'NONE' ? { notice: NOTHING_SIGNED } : {}) };
}
export const paperBody = (employeeId: string, { noticeId, signedOn, notice, bank }: PaperForm) => ({ employeeId, noticeId, notice, bank: bank === 'NONE' ? null : bank, signedOn });

/** For a paper about another version than that of today. */
export function otherVersionText(versions: readonly NoticeVersion[], noticeId: string, today: string): string | null {
  const chosen = versions.find(({ id }) => id === noticeId);
  if (!chosen || chosen === versionOf(versions, today)) return null;
  return chosen.from > today
    ? `This version has not started. It counts from ${formatDay(chosen.from)} on. Until then the person still has to read the version of today.`
    : 'This is an older version. It is recorded, but the person still has to read the version of today.';
}
