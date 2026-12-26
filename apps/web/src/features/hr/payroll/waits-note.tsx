import type { PayChange } from '@/hooks/use-pay-changes';
import { Note } from '../ui/basics';
import { CHANGE_WORDS, changeText } from './change-words';
import { companyToday } from './payroll-format';

/** In a window whose change waits, before it is saved. */
export function WaitsNote({ what }: { what: 'amount' | 'account' }) {
  return <Note icon="info">{CHANGE_WORDS.before(what)}</Note>;
}

/** What waits for the Owner, and what was refused lately. Nothing when there is neither. */
export function ChangeList({ label, changes }: { label: string; changes: PayChange[] }) {
  if (!changes.length) return null;
  const today = companyToday();
  return (
    <ul aria-label={label} className="flex flex-col gap-3 border-t border-hr-pressed px-4 py-3">
      {changes.map((change) => (
        <li key={change.id} className="wrap-anywhere"><Note icon={change.refused ? 'close' : 'clock'}>{changeText(change, today)}</Note></li>
      ))}
    </ul>
  );
}
