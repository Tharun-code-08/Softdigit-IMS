import { Note } from '../ui/basics';

/** What is said after saving, in place of what was saved. */
export const SENT = 'Sent to the Owner';

/** In a window whose change waits, before it is saved. */
export function WaitsNote({ what }: { what: 'amount' | 'account' }) {
  return <Note icon="info">The Owner has to say yes. Until then the old {what} counts.</Note>;
}
