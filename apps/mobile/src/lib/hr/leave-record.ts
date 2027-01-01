import type { Href } from 'expo-router';
import { leavePage, permissionPage } from '@/lib/hr/hr-pages';
import { countText, deciderText } from '@/lib/hr/leave-text';
import type { RecordAs, Recorded, RecordedLine } from '@/lib/hr/leave-types';
import { people as peopleText } from '@/lib/hr/payroll-format';
import { NOT_DONE } from '@/lib/hr/save-problem';

/** The words for recording leave for one person or many. The website's features/hr/leave/RecordLeaveDialog. */

/** The server's own limit for one save. */
export const MOST_PEOPLE = 200;

type Verb = { label: string; done: string; past: string };
/** FILED: nothing counts yet, it goes to whoever decides. */
export const RECORD_VERB: Record<RecordAs, Verb> = {
  RECORDED: { label: 'Record leave', done: 'Leave recorded', past: 'recorded' },
  FILED: { label: 'Send request', done: 'Request sent', past: 'sent' },
};
const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** What is missing before the server is asked. */
export const recordProblems = ({ people, typeId }: { people: readonly unknown[]; typeId: string }): Record<string, string> => ({
  ...((people.length === 0 || people.length > MOST_PEOPLE) && { people: `Choose 1 to ${MOST_PEOPLE} people.` }),
  ...(!typeId && { typeId: 'Choose a leave type from the list.' }),
});

export type TakesText = { type: string; from: string; yearStart: number; as: RecordAs };
/** What a line says: what it takes and who decides about it, or why it is not possible. */
export function recordedText({ ok, count, decides, problem }: RecordedLine, { as, ...about }: TakesText): string {
  if (!ok || !count) return problem ?? NOT_DONE;
  const takes = countText(count, about);
  return as === 'FILED' ? `${takes} ${decides ? `It goes to ${deciderText(decides)}.` : 'It counts at once.'}` : takes;
}
/** What is there already on one of the days, with its page. Only the sentence of the server says whether it is leave or permission. */
export function otherPage({ details, problem }: Pick<RecordedLine, 'details' | 'problem'>): { href: Href; label: string } | null {
  if (!details) return null;
  return / permission on /.test(problem ?? '') ? { href: permissionPage(details.requestId), label: 'Open that permission' } : { href: leavePage(details.requestId), label: 'Open that leave' };
}
export const recordedName = ({ name }: Pick<RecordedLine, 'name'>) => name || 'Somebody who is no longer here';

export const possibleOf = ({ results }: Recorded) => results.filter(({ ok }) => ok).length;
/** "Possible for 2 of 3 people. The others get no leave. The list says why." */
export function possibleText(answer: Recorded): string {
  const possible = possibleOf(answer);
  return `Possible for ${possible} of ${peopleText(answer.results.length)}.${possible < answer.results.length ? ' The others get no leave. The list says why.' : ''}`;
}
export const recordLabel = (answer: Recorded, as: RecordAs) => (answer.results.length <= 1 ? RECORD_VERB[as].label : `${RECORD_VERB[as].label} for ${peopleText(possibleOf(answer))}`);

/** After a save that did not work for everybody: "Recorded for 2 of 3 people", and who is without it. */
export const savedTitle = ({ done, results }: Recorded, as: RecordAs) => (done > 0 ? `${capital(RECORD_VERB[as].past)} for ${done} of ${peopleText(results.length)}` : `Nothing was ${RECORD_VERB[as].past}`);
export const notSavedText = (answer: Recorded, as: RecordAs) => `Not ${RECORD_VERB[as].past}: ${peopleText(answer.results.length - possibleOf(answer))}`;
export const doneText = ({ done, results }: Recorded, as: RecordAs) => (results.length <= 1 ? RECORD_VERB[as].done : `${RECORD_VERB[as].done} for ${peopleText(done)}`);
