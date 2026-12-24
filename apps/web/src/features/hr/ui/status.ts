import type { HrIconName } from './icons';

export type Tone = 'neutral' | 'accent' | 'info' | 'success' | 'warning' | 'danger';

const status = <T extends Record<string, { label: string; icon: HrIconName; tone: Tone }>>(map: T) => map;

/** Every status word of the HR design, in one place. */
export const STATUS = status({
  present: { label: 'Present', icon: 'check', tone: 'success' },
  late: { label: 'Late', icon: 'clock', tone: 'warning' },
  absent: { label: 'Absent', icon: 'close', tone: 'danger' },
  leave: { label: 'On leave', icon: 'sun', tone: 'info' },

  outside: { label: 'Outside the shop', icon: 'warning', tone: 'warning' },
  'sent-late': { label: 'Sent late', icon: 'warning', tone: 'warning' },
  'no-location': { label: 'No location', icon: 'warning', tone: 'warning' },
  'no-flag': { label: 'No flag', icon: 'check', tone: 'neutral' },

  read: { label: 'Has read it', icon: 'check', tone: 'success' },
  'not-read': { label: 'Not read yet', icon: 'clock', tone: 'neutral' },
  'not-agreed': { label: 'Does not agree', icon: 'close', tone: 'danger' },
  'bank-yes': { label: 'Yes', icon: 'check', tone: 'success' },
  'bank-no': { label: 'No', icon: 'close', tone: 'danger' },
  'bank-open': { label: 'No answer yet', icon: 'clock', tone: 'neutral' },

  active: { label: 'Active', icon: 'check', tone: 'success' },
  notice: { label: 'On notice', icon: 'clock', tone: 'warning' },
  archived: { label: 'Archived', icon: 'minus', tone: 'neutral' },
  using: { label: 'Using the app', icon: 'check', tone: 'success' },
  invited: { label: 'Invited', icon: 'clock', tone: 'neutral' },
  'not-invited': { label: 'Not invited', icon: 'minus', tone: 'neutral' },
  'invitation-ended': { label: 'Invitation ended', icon: 'warning', tone: 'warning' },
  blocked: { label: 'Blocked', icon: 'lock', tone: 'danger' },
  'other-login': { label: 'Uses another login', icon: 'info', tone: 'neutral' },
  'new-phone': { label: 'New phone', icon: 'smartphone', tone: 'warning' },
  'phone-in-use': { label: 'In use', icon: 'check', tone: 'success' },
  'phone-waiting': { label: 'Waiting for you', icon: 'clock', tone: 'warning' },
  'phone-signed-out': { label: 'Signed out', icon: 'logout', tone: 'neutral' },
  'works-for-hr': { label: 'Works for HR', icon: 'check', tone: 'accent' },
  'login-paused': { label: 'Paused', icon: 'lock', tone: 'neutral' },
  exited: { label: 'Exited', icon: 'logout', tone: 'neutral' },
  'pay-hidden': { label: 'Pay is hidden', icon: 'lock', tone: 'neutral' },

  'import-error': { label: 'Error', icon: 'x-circle', tone: 'danger' },
  'import-warning': { label: 'Warning', icon: 'warning', tone: 'warning' },

  waiting: { label: 'Waiting', icon: 'clock', tone: 'neutral' },
  approved: { label: 'Approved', icon: 'check', tone: 'success' },
  rejected: { label: 'Rejected', icon: 'close', tone: 'danger' },
  cancelled: { label: 'Cancelled', icon: 'minus', tone: 'neutral' },

  'setup-done': { label: 'Done', icon: 'check', tone: 'success' },
  'setup-missing': { label: 'Missing', icon: 'x-circle', tone: 'danger' },
  'setup-look': { label: 'Worth a look', icon: 'eye', tone: 'warning' },

  current: { label: 'Current', icon: 'check', tone: 'success' },
  upcoming: { label: 'Upcoming', icon: 'clock', tone: 'info' },
  ended: { label: 'Ended', icon: 'minus', tone: 'neutral' },

  'ends-soon': { label: 'Ends soon', icon: 'clock', tone: 'warning' },
  expired: { label: 'Ended', icon: 'warning', tone: 'danger' },
  deleted: { label: 'Deleted', icon: 'minus', tone: 'neutral' },

  'run-draft': { label: 'Draft', icon: 'edit', tone: 'neutral' },
  'run-review': { label: 'In review', icon: 'eye', tone: 'info' },
  'run-approved': { label: 'Approved', icon: 'check', tone: 'accent' },
  'run-paid': { label: 'Paid', icon: 'check-circle', tone: 'success' },
});

export type StatusName = keyof typeof STATUS;
