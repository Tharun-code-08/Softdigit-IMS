import type { Status, StatusTone } from '@/lib/kit/status';

/** The words and colours for how something in HR stands: every one of the website's features/hr/ui/status, which a test holds it to. */
export type HrTone = StatusTone;

const STATUS = {
  present: { label: 'Present', tone: 'success' },
  late: { label: 'Late', tone: 'warning' },
  absent: { label: 'Absent', tone: 'danger' },
  leave: { label: 'On leave', tone: 'info' },

  'unpaid-leave': { label: 'Unpaid leave', tone: 'danger' },
  'day-off': { label: 'Day off', tone: 'default' },
  holiday: { label: 'Holiday', tone: 'primary' },
  in: { label: 'In', tone: 'success' },
  'not-in': { label: 'Not in', tone: 'danger' },
  'starts-later': { label: 'Starts later', tone: 'default' },
  'not-checked-out': { label: 'Not checked out', tone: 'warning' },
  'not-complete': { label: 'Not complete', tone: 'warning' },
  'no-shift': { label: 'No shift', tone: 'warning' },
  'to-be-marked': { label: 'To be marked by HR', tone: 'warning' },
  'no-attendance': { label: 'No attendance', tone: 'default' },
  'still-to-come': { label: 'Still to come', tone: 'default' },
  closed: { label: 'Closed automatically', tone: 'default' },
  'month-open': { label: 'Open', tone: 'info' },
  'month-closed': { label: 'Closed', tone: 'success' },
  'month-paid': { label: 'Closed and paid', tone: 'default' },
  corrected: { label: 'Corrected by HR', tone: 'default' },
  kept: { label: 'Kept as it is', tone: 'default' },
  'for-hr': { label: 'Waiting for HR', tone: 'warning' },

  counts: { label: 'Counts', tone: 'success' },
  'to-look-at': { label: 'To look at', tone: 'warning' },
  refused: { label: 'Refused', tone: 'danger' },
  accepted: { label: 'Accepted', tone: 'success' },
  confirmed: { label: 'Confirmed', tone: 'success' },
  'double-pay': { label: 'Double pay', tone: 'success' },
  'other-day-off': { label: 'Other day off', tone: 'info' },
  outside: { label: 'Outside the shop', tone: 'warning' },
  'no-location': { label: 'No location', tone: 'warning' },
  'poor-location': { label: 'Location not exact', tone: 'warning' },
  'fake-location': { label: 'Fake location', tone: 'warning' },
  'time-not-sure': { label: 'Time not sure', tone: 'warning' },
  'not-by-phone': { label: 'Does not check in by phone', tone: 'warning' },
  'photo-missing': { label: 'Photo missing', tone: 'warning' },
  'face-different': { label: 'Face does not match', tone: 'warning' },
  'face-not-checked': { label: 'Face not checked', tone: 'default' },
  'after-time': { label: 'After the last time', tone: 'warning' },
  'sent-later': { label: 'Sent later', tone: 'default' },

  read: { label: 'Has read it', tone: 'success' },
  'not-read': { label: 'Not read yet', tone: 'default' },
  'not-agreed': { label: 'Does not agree', tone: 'danger' },
  'bank-yes': { label: 'Yes', tone: 'success' },
  'bank-no': { label: 'No', tone: 'danger' },
  'bank-open': { label: 'No answer yet', tone: 'default' },

  active: { label: 'Active', tone: 'success' },
  notice: { label: 'On notice', tone: 'warning' },
  archived: { label: 'Archived', tone: 'default' },
  using: { label: 'Using the app', tone: 'success' },
  invited: { label: 'Invited', tone: 'default' },
  'not-invited': { label: 'Not invited', tone: 'default' },
  'invitation-ended': { label: 'Invitation ended', tone: 'warning' },
  blocked: { label: 'Blocked', tone: 'danger' },
  'other-login': { label: 'Uses another login', tone: 'default' },
  'new-phone': { label: 'New phone', tone: 'warning' },
  'phone-in-use': { label: 'In use', tone: 'success' },
  'phone-waiting': { label: 'Waiting for you', tone: 'warning' },
  'phone-signed-out': { label: 'Signed out', tone: 'default' },
  'face-not-registered': { label: 'Face not registered', tone: 'warning' },
  'face-asked': { label: 'Not registered yet', tone: 'default' },
  'face-refused': { label: 'Refused', tone: 'default' },
  'face-waits': { label: 'To confirm', tone: 'warning' },
  'face-registered': { label: 'Registered', tone: 'success' },
  'face-again': { label: 'To register again', tone: 'default' },
  'works-for-hr': { label: 'Works for HR', tone: 'primary' },
  'login-paused': { label: 'Paused', tone: 'default' },
  exited: { label: 'Exited', tone: 'default' },
  'pay-hidden': { label: 'Pay is hidden', tone: 'default' },

  'import-error': { label: 'Error', tone: 'danger' },
  'import-warning': { label: 'Warning', tone: 'warning' },

  waiting: { label: 'Waiting', tone: 'default' },
  approved: { label: 'Approved', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'default' },

  'setup-done': { label: 'Done', tone: 'success' },
  'setup-missing': { label: 'Missing', tone: 'danger' },
  'setup-look': { label: 'Worth a look', tone: 'warning' },

  current: { label: 'Current', tone: 'success' },
  upcoming: { label: 'Upcoming', tone: 'info' },
  ended: { label: 'Ended', tone: 'default' },

  'ends-soon': { label: 'Ends soon', tone: 'warning' },
  expired: { label: 'Ended', tone: 'danger' },
  deleted: { label: 'Deleted', tone: 'default' },

  'run-draft': { label: 'Draft', tone: 'default' },
  'run-review': { label: 'In review', tone: 'info' },
  'run-approved': { label: 'Approved', tone: 'primary' },
  'leaver-run': { label: 'Leaver run', tone: 'info' },
  'extra-run': { label: 'Extra run', tone: 'info' },
  'owner-run': { label: 'Your own run', tone: 'default' },
  'run-part': { label: 'Partly paid', tone: 'warning' },
  'pay-open': { label: 'Still to pay', tone: 'warning' },
  'pay-held': { label: 'Held', tone: 'default' },
  'pay-sent': { label: 'With the bank', tone: 'info' },
  'pay-paid': { label: 'Paid', tone: 'success' },
  'pay-came-back': { label: 'Came back', tone: 'danger' },
  'pay-mistake': { label: 'Recorded by mistake', tone: 'default' },
  'run-paid': { label: 'Paid', tone: 'success' },
  'due-open': { label: 'To pay', tone: 'default' },
  'due-part': { label: 'Partly paid', tone: 'warning' },
  'due-late': { label: 'Late', tone: 'danger' },
} as const satisfies Record<string, { label: string; tone: HrTone }>;

export type StatusName = keyof typeof STATUS;

/** A newer server can send something that this build has no word for. */
export const SOMETHING_NEW = 'Something new';
export const statusWord = (status: StatusName | undefined): string => (status && STATUS[status]?.label) ?? SOMETHING_NEW;
export const statusTone = (status: StatusName | undefined): HrTone => (status && STATUS[status]?.tone) ?? 'default';
/** The word and the colour together, as the pieces of components/kit take them. */
export const statusOf = (status: StatusName | undefined): Status => ({ label: statusWord(status), tone: statusTone(status) });
