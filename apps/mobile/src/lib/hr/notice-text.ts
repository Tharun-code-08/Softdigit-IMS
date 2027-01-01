import { clockOf } from '@/lib/hr/clock';
import { addDays, formatDate, formatDay } from '@/lib/hr/dates';
import type { NoticeDraft, NoticePeopleState, NoticePerson, NoticeState, NoticeText, PaperAnswer, PublishedNotice } from '@/lib/hr/notice-types';
import type { StatusName } from '@/lib/hr/status-words';

/** The privacy notice: its text, what is still missing, and what people answered. The website's features/hr/notice. */

export const MOST_CHARACTERS = 20_000;

export type Block = { heading: boolean; text: string };
/** Plain text. A line that starts with "# " is a heading, an empty line ends a paragraph. */
export function blocksOf(text: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const end = () => {
    if (paragraph.length > 0) blocks.push({ heading: false, text: paragraph.join('\n') });
    paragraph = [];
  };
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('# ')) {
      end();
      blocks.push({ heading: true, text: line.slice(2).trim() });
    } else if (line.trim()) paragraph.push(line);
    else end();
  }
  end();
  return blocks;
}
/** A text in parts, so that a place that is still open stands out. */
export const partsOf = (text: string): { text: string; isOpen: boolean }[] =>
  text.split(/(\[\[[^\]\n]*(?:\]\])?)/).filter(Boolean).map((part) => ({ text: part, isOpen: part.startsWith('[[') }));

/** What still has to be filled in: `[[name of the payment service]]`. An opening without its end counts too. */
export const openPlaces = (...texts: (string | null)[]): string[] =>
  [...new Set(texts.flatMap((text) => [...(text ?? '').matchAll(/\[\[([^\]\n]*)(?:\]\])?/g)].map((match) => match[1].trim() || 'an empty place')))];

/** Why this draft cannot be published, by field. */
export function notReady({ text, textTamil, bankText, bankTextTamil, contactName, contactReach }: NoticeText): Partial<Record<keyof NoticeText, string>> {
  const found: Partial<Record<keyof NoticeText, string>> = {};
  if (!text.trim()) found.text = 'Write the notice.';
  if (!bankText.trim()) found.bankText = 'Write what the bank account is used for.';
  if (textTamil?.trim() && !bankTextTamil?.trim()) found.bankTextTamil = 'The notice is in Tamil too, so this text is needed in Tamil.';
  if (bankTextTamil?.trim() && !textTamil?.trim()) found.textTamil = 'The bank text is in Tamil too, so the notice is needed in Tamil.';
  if (!contactName.trim()) found.contactName = 'Enter who people can talk to.';
  if (!contactReach.trim()) found.contactReach = 'Enter a phone number or an email address.';
  for (const [field, value] of Object.entries({ text, textTamil, bankText, bankTextTamil, contactName, contactReach })) {
    const open = openPlaces(value);
    if (open.length > 0) found[field as keyof NoticeText] = `Fill in: ${open.join(', ')}.`;
  }
  return found;
}

const bankPart = ({ bankText, bankTextTamil }: NoticeText) => `${bankText.trim()}\n\n${bankTextTamil?.trim() ?? ''}`;
/** Then everybody is asked for the yes again. */
export const bankTextChanged = (draft: NoticeText, before: PublishedNotice | null) => !before || bankPart(draft) !== bankPart(before);

/** Every published version, the newest first, also those that are over. */
export const versionsOf = ({ coming, current, earlier }: NoticeState): PublishedNotice[] => [coming, current, ...earlier].filter((one) => one !== null);
export const versionStatus = ({ id }: Pick<PublishedNotice, 'id'>, { coming, current }: NoticeState): StatusName => (id === coming?.id ? 'upcoming' : id === current?.id ? 'current' : 'ended');
/** "27 Nov 2026, Asha Rao": the day by the clocks of the company. */
export const publishedText = ({ publishedAt, publishedBy }: PublishedNotice) => [formatDate(clockOf(publishedAt).date), publishedBy].filter(Boolean).join(', ');
export const languagesText = ({ textTamil }: NoticeText) => (textTamil ? 'English, Tamil' : 'English');

export const NOTICE_WORDS = {
  about: 'What you collect about your staff, and why. Everybody reads it before they check in.',
  off: { title: 'The privacy notice is not switched on', message: 'Once it is switched on for your company, you write the notice here and see who has read it.' },
  readOnly: 'Only the Owner and HR can change the notice or record a signature.',
  first: 'People see it only after you publish it.',
  next: 'It starts with the text of the newest version. People see it only after you publish it.',
  noVersion: { title: 'No version yet', message: 'Every version you publish stays in this list.' },
  nobody: { title: 'Nobody can read it yet', message: 'Publish a notice first. Then this list shows who has read it.' },
  editor: 'A line that starts with # and a space is a heading. Write [[ ]] around what you still have to fill in: a text with such a place cannot be published.',
  bank: 'Asked apart from the notice. When this text changes, everybody is asked for the yes again.',
  bankAnswer: 'The person answers this with yes or no, apart from the notice.',
  PUBLISH: {
    subtitle: 'A published text cannot be changed any more.', hint: 'Until the day before, the version of today holds.', label: 'Publish', done: 'Notice published',
    everybody: 'Everybody has to read it. From the first day on, the phone app shows it before the next check-in. That is so after a small correction too.',
    bankAgain: 'Everybody is asked about the bank account again. The bank text is new. Accounts that are saved stay in use, but a new number needs the new yes first.',
    bankStays: 'The answers about the bank account stay. The bank text has not changed.',
  },
  TAKE_BACK: { label: 'Take it back', done: 'Version taken back' },
  PAPER: { title: 'Signed on paper', read: 'The person signed that they have read the notice', done: 'Signature recorded', nothing: 'Tick the notice, or choose the answer for the bank account.' },
} as const;

/** What stands in the way of publishing the draft: what is missing in it, and a version that waits. Empty: it is ready. */
export function beforePublishing({ draft, coming }: Pick<NoticeState, 'draft' | 'coming'>): string[] {
  if (!draft) return [];
  const waits = coming ? [`Version ${coming.version} is coming on ${formatDay(coming.from)}. Only one can wait, so take it back or let it start first.`] : [];
  return [...Object.values(notReady(draft)), ...waits];
}
/** While no version is in force. */
export const notInForceText = ({ coming }: Pick<NoticeState, 'coming'>) => (coming ? `Version ${coming.version} starts on ${formatDay(coming.from)}.` : 'Publish one before people check in with the phone app.');
export const takeBackNoticeText = ({ from }: Pick<PublishedNotice, 'from'>) => `It does not start on ${formatDay(from)}. Its text becomes the draft again.`;

/** So far ahead a version can start. */
export const lastFirstDay = (today: string) => addDays(today, 365);

/** What is typed in the editor. */
export type NoticeForm = { [K in keyof NoticeText]: string };
/** A first draft starts with the text of the newest version. */
export const formOfNotice = (start: NoticeText | null): NoticeForm => ({
  text: start?.text ?? '', textTamil: start?.textTamil ?? '', bankText: start?.bankText ?? '', bankTextTamil: start?.bankTextTamil ?? '', contactName: start?.contactName ?? '', contactReach: start?.contactReach ?? '',
});
const LONG_FIELDS = ['text', 'textTamil', 'bankText', 'bankTextTamil'] as const;
/** An unfinished draft can be saved, only not one that is too long. */
export const noticeProblems = (form: NoticeForm): Record<string, string> =>
  Object.fromEntries(LONG_FIELDS.filter((name) => form[name].length > MOST_CHARACTERS).map((name) => [name, `Use at most ${MOST_CHARACTERS.toLocaleString('en-IN')} characters.`]));
export const isTamilField = (name: string) => name === 'textTamil' || name === 'bankTextTamil';
/** What is sent. A text in Tamil with nothing in it is none. */
export const noticeText = ({ text, textTamil, bankText, bankTextTamil, contactName, contactReach }: NoticeForm): NoticeText => ({
  text, textTamil: textTamil.trim() ? textTamil : null, bankText, bankTextTamil: bankTextTamil.trim() ? bankTextTamil : null, contactName: contactName.trim(), contactReach: contactReach.trim(),
});
export const contactText = ({ contactName, contactReach }: Pick<NoticeText, 'contactName' | 'contactReach'>) =>
  `For questions and complaints: ${[contactName, contactReach].filter(Boolean).join(', ') || 'nobody is named yet'}`;

/** The draft to open, with the version it is saved against. Null: there is none yet, and nobody else may have saved one by then. */
export const editorStart = (state: NoticeState): { start: NoticeText | null; version: number | null } => {
  const draft: NoticeDraft | null = state.draft;
  return { start: draft ?? versionsOf(state)[0] ?? null, version: draft?.version ?? null };
};

const ANSWER_STATUS = { READ: 'read', NOT_AGREED: 'not-agreed' } as const satisfies Record<string, StatusName>;
const BANK_STATUS = { YES: 'bank-yes', NO: 'bank-no' } as const satisfies Record<string, StatusName>;
export const answerStatus = ({ answer }: Pick<NoticePerson, 'answer'>): StatusName => (answer ? ANSWER_STATUS[answer] : 'not-read');
export const bankStatus = ({ bank }: Pick<NoticePerson, 'bank'>): StatusName => (bank ? BANK_STATUS[bank] : 'bank-open');
/** "Version 2, Wed 2 Dec 2026, on paper": which version they answered last. */
export const answeredText = ({ version, at, how }: Pick<NoticePerson, 'version' | 'at' | 'how'>) =>
  (version && at ? `Version ${version}, ${formatDay(at)}, ${how === 'PAPER' ? 'on paper' : 'in the app'}` : 'No version so far');
/** What HR does about the answer. Null: nothing. */
export const answerToDo = ({ answer }: Pick<NoticePerson, 'answer'>) => (answer === 'NOT_AGREED' ? 'Talk to this person, then mark their days yourself.' : null);
export const bankToDo = ({ bank, hasAccount }: Pick<NoticePerson, 'bank' | 'hasAccount'>) => (bank === 'NO' && hasAccount !== false ? 'Empty the account, or get a new yes on paper.' : null);

export const NOTICE_SHOWN: { value: NoticePeopleState | ''; label: string }[] = [
  { value: '', label: 'Everybody' },
  { value: 'NOT_YET', label: 'Not read yet' },
  { value: 'READ', label: 'Read' },
  { value: 'NOT_AGREED', label: 'Not agreed' },
  { value: 'NO_BANK_YES', label: 'No answer for the bank account' },
  { value: 'BANK_NO', label: 'No for the bank account' },
];

/** What was signed on paper. `bank` NONE: nothing about the account. */
export type PaperForm = { noticeId: string; signedOn: string; notice: boolean; bank: 'NONE' | 'YES' | 'NO' };
export const BANK_CHOICES: { value: PaperForm['bank']; label: string }[] = [{ value: 'NONE', label: 'Not on this paper' }, { value: 'YES', label: 'Yes, the account may be used' }, { value: 'NO', label: 'No' }];
const inForce = (versions: readonly PublishedNotice[], today: string) => versions.find(({ from }) => from <= today);
/** A paper mostly has the version in force, not one that is still to come. */
export const paperStart = (versions: readonly PublishedNotice[], today: string): PaperForm => ({ noticeId: (inForce(versions, today) ?? versions[0])?.id ?? '', signedOn: today, notice: true, bank: 'NONE' });
export const versionOptions = (versions: readonly PublishedNotice[]) => versions.map(({ id, version, from }) => ({ value: id, label: `Version ${version}, from ${formatDay(from)}` }));
/** For a version that is not the one of today. */
export function otherVersionText(versions: readonly PublishedNotice[], noticeId: string, today: string): string | null {
  const chosen = versions.find(({ id }) => id === noticeId);
  if (!chosen || chosen.id === inForce(versions, today)?.id) return null;
  return chosen.from > today
    ? `This version has not started. It counts from ${formatDay(chosen.from)} on. Until then the person still has to read the version of today.`
    : 'This is an older version. It is recorded, but the person still has to read the version of today.';
}
export function paperProblems({ signedOn, notice, bank }: PaperForm, today: string): Record<string, string> {
  const day = !signedOn ? 'Choose the day on the paper.' : signedOn > today ? 'Choose today or an earlier day.' : '';
  return { ...(day && { signedOn: day }), ...(!notice && bank === 'NONE' && { notice: NOTICE_WORDS.PAPER.nothing }) };
}
export const paperAnswer = (employeeId: string, { noticeId, signedOn, notice, bank }: PaperForm): PaperAnswer => ({ employeeId, noticeId, notice, bank: bank === 'NONE' ? null : bank, signedOn });
