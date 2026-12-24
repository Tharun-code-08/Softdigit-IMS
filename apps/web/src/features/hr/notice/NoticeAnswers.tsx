import type { NoticePerson } from '@/hooks/use-hr-notice';
import { formatDay } from '../data/dates';
import { Badge } from '../ui/basics';
import { ANSWER_STATUS, BANK_STATUS } from './notice-text';

const STACK = 'flex flex-col items-start gap-1';

/** What a person answered to the version in force, and which version they answered last. */
export function NoticeAnswer({ person }: { person: NoticePerson }) {
  return (
    <span className={STACK}>
      <Badge status={person.answer ? ANSWER_STATUS[person.answer] : 'not-read'} />
      <span className="hr-foot text-hr-muted">{person.version ? `Version ${person.version}, ${formatDay(person.at!)}, ${person.how === 'PAPER' ? 'on paper' : 'in the app'}` : 'No version so far'}</span>
      {person.answer === 'NOT_AGREED' && <span className="hr-foot">Talk to this person, then mark their days yourself.</span>}
    </span>
  );
}

export function NoticeBankAnswer({ person }: { person: NoticePerson }) {
  return (
    <span className={STACK}>
      <Badge status={person.bank ? BANK_STATUS[person.bank] : 'bank-open'} />
      {person.bank === 'NO' && person.hasAccount !== false && <span className="hr-foot">Empty the account, or get a new yes on paper.</span>}
    </span>
  );
}
