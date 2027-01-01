import { plainDayText } from '../when';
import type { MoreOf, SetupDocument } from '../types';
import { answerText } from '../words';
import { formatMoney } from '@/lib/format-money';

/** The setup as `OwnFields` reads it, with the fields of a deal, a person or a company in place of a lead's. */
export const withFieldsOf = (document: SetupDocument | undefined, of: MoreOf): SetupDocument | undefined => document && { ...document, questions: [], fields: document.moreFields[of] };

/** What is known in the shop's own fields, for `Facts`. An empty one is left out. */
export function moreFacts(document: SetupDocument | undefined, of: MoreOf, answers: Record<string, unknown> = {}): { label: string; value: React.ReactNode }[] {
  return (document?.moreFields[of] ?? []).filter((one) => one.active).map(({ key, label, type }) => {
    const text = answerText(answers[key]);
    if (!text) return { label, value: null };
    if (type === 'date') return { label, value: plainDayText(text) };
    if (type === 'money') return { label, value: formatMoney(Number(text)) };
    // Only an http address becomes a link: an old answer may be anything.
    if (type === 'link' && /^https?:\/\//i.test(text)) return { label, value: <a href={text} target="_blank" rel="noopener noreferrer" className="underline">{text}</a> };
    return { label, value: text };
  });
}
