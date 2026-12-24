import type { StatusName } from '../ui/status';
import type { Notice, NoticeText, PeopleFilter, PersonAnswer } from './notice-types';

export const MOST_CHARACTERS = 20_000;

export type Block = { heading: boolean; text: string };
/** Plain text. A line that starts with "# " is a heading, an empty line ends a paragraph. */
export function blocksOf(text: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const end = () => { if (paragraph.length) blocks.push({ heading: false, text: paragraph.join('\n') }); paragraph = []; };
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('# ')) { end(); blocks.push({ heading: true, text: line.slice(2).trim() }); }
    else if (line.trim()) paragraph.push(line);
    else end();
  }
  end();
  return blocks;
}

/** What still has to be filled in: `[[name of the payment service]]`. An opening without its end counts too. */
export const openPlaces = (...texts: (string | null)[]) =>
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
  for (const [field, value] of Object.entries({ text, textTamil, bankText, bankTextTamil })) {
    const open = openPlaces(value);
    if (open.length) found[field as keyof NoticeText] = `Fill in: ${open.join(', ')}.`;
  }
  return found;
}

const bankPart = (notice: NoticeText) => `${notice.bankText.trim()}\n\n${notice.bankTextTamil?.trim() ?? ''}`;
export const bankTextChanged = (draft: NoticeText, before: Notice | null) => !before || bankPart(draft) !== bankPart(before);

export const ANSWER_STATUS = { READ: 'read', NOT_AGREED: 'not-agreed' } as const satisfies Record<string, StatusName>;
export const BANK_STATUS = { YES: 'bank-yes', NO: 'bank-no' } as const satisfies Record<string, StatusName>;

export const FILTERS: { value: PeopleFilter | 'ALL'; label: string }[] = [
  { value: 'ALL', label: 'Everybody' },
  { value: 'NOT_YET', label: 'Not read yet' },
  { value: 'READ', label: 'Read' },
  { value: 'NOT_AGREED', label: 'Not agreed' },
  { value: 'NO_BANK_YES', label: 'No answer for the bank account' },
  { value: 'BANK_NO', label: 'No for the bank account' },
];
export const isIn = (person: PersonAnswer, filter: PeopleFilter | 'ALL') => {
  switch (filter) {
    case 'ALL': return true;
    case 'NOT_YET': return person.answer === null;
    case 'NO_BANK_YES': return person.bank === null;
    case 'BANK_NO': return person.bank === 'NO';
    default: return person.answer === filter;
  }
};
