import type { HrIconName } from './icons';

export type Tone = 'neutral' | 'accent' | 'info' | 'success' | 'warning' | 'danger';

const status = <T extends Record<string, { label: string; icon: HrIconName; tone: Tone }>>(map: T) => map;

/** Every status word of the HR design, in one place. */
export const STATUS = status({
  present: { label: 'Present', icon: 'check', tone: 'success' },
  late: { label: 'Late', icon: 'clock', tone: 'warning' },
  absent: { label: 'Absent', icon: 'close', tone: 'danger' },
  leave: { label: 'On leave', icon: 'sun', tone: 'info' },

  'unpaid-leave': { label: 'Unpaid leave', icon: 'sun-off', tone: 'danger' },
  'day-off': { label: 'Day off', icon: 'minus', tone: 'neutral' },
  holiday: { label: 'Holiday', icon: 'star', tone: 'accent' },
  in: { label: 'In', icon: 'check-circle', tone: 'success' },
  'not-in': { label: 'Not in', icon: 'x-circle', tone: 'danger' },
  'starts-later': { label: 'Starts later', icon: 'more', tone: 'neutral' },
  'not-checked-out': { label: 'Not checked out', icon: 'logout', tone: 'warning' },
  'not-complete': { label: 'Not complete', icon: 'warning', tone: 'warning' },
  'no-shift': { label: 'No shift', icon: 'calendar', tone: 'warning' },
  'to-be-marked': { label: 'To be marked by HR', icon: 'edit', tone: 'warning' },
  'no-attendance': { label: 'No attendance', icon: 'minus', tone: 'neutral' },
  'still-to-come': { label: 'Still to come', icon: 'minus', tone: 'neutral' },
  closed: { label: 'Closed automatically', icon: 'lock', tone: 'neutral' },
  'month-open': { label: 'Open', icon: 'edit', tone: 'info' },
  'month-closed': { label: 'Closed', icon: 'lock', tone: 'success' },
  'month-paid': { label: 'Closed and paid', icon: 'lock', tone: 'neutral' },
  corrected: { label: 'Corrected by HR', icon: 'edit', tone: 'neutral' },
  kept: { label: 'Kept as it is', icon: 'check', tone: 'neutral' },
  'for-hr': { label: 'Waiting for HR', icon: 'eye', tone: 'warning' },

  counts: { label: 'Counts', icon: 'check', tone: 'success' },
  'to-look-at': { label: 'To look at', icon: 'eye', tone: 'warning' },
  refused: { label: 'Refused', icon: 'x-circle', tone: 'danger' },
  accepted: { label: 'Accepted', icon: 'check', tone: 'success' },
  confirmed: { label: 'Confirmed', icon: 'check', tone: 'success' },
  'double-pay': { label: 'Double pay', icon: 'check', tone: 'success' },
  'other-day-off': { label: 'Other day off', icon: 'calendar', tone: 'info' },
  outside: { label: 'Outside the shop', icon: 'warning', tone: 'warning' },
  'no-location': { label: 'No location', icon: 'warning', tone: 'warning' },
  'poor-location': { label: 'Location not exact', icon: 'warning', tone: 'warning' },
  'fake-location': { label: 'Fake location', icon: 'warning', tone: 'warning' },
  'time-not-sure': { label: 'Time not sure', icon: 'warning', tone: 'warning' },
  'not-by-phone': { label: 'Does not check in by phone', icon: 'warning', tone: 'warning' },
  'photo-missing': { label: 'Photo missing', icon: 'warning', tone: 'warning' },
  'after-time': { label: 'After the last time', icon: 'warning', tone: 'warning' },
  'sent-later': { label: 'Sent later', icon: 'clock', tone: 'neutral' },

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
  'owner-run': { label: 'Your own run', icon: 'lock', tone: 'neutral' },
  'run-part': { label: 'Partly paid', icon: 'clock', tone: 'warning' },
  'pay-open': { label: 'Still to pay', icon: 'clock', tone: 'warning' },
  'pay-held': { label: 'Held', icon: 'lock', tone: 'neutral' },
  'pay-paid': { label: 'Paid', icon: 'check-circle', tone: 'success' },
  'pay-came-back': { label: 'Came back', icon: 'warning', tone: 'danger' },
  'pay-mistake': { label: 'Recorded by mistake', icon: 'minus', tone: 'neutral' },
  'run-paid': { label: 'Paid', icon: 'check-circle', tone: 'success' },
});

export type StatusName = keyof typeof STATUS;
