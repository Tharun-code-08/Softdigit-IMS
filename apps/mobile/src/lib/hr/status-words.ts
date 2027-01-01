/** The words and colours for how a day, a check-in or a request stands, from the website's features/hr/ui/status: those this app shows so far. */
export type HrTone = 'default' | 'success' | 'warning' | 'danger' | 'info' | 'primary';

const STATUS = {
  present: { label: 'Present', tone: 'success' },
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
  'new-phone': { label: 'New phone', tone: 'warning' },
  'not-by-phone': { label: 'Does not check in by phone', tone: 'warning' },
  'face-different': { label: 'Face does not match', tone: 'warning' },
  'face-not-checked': { label: 'Face not checked', tone: 'default' },
  'face-not-registered': { label: 'Face not registered', tone: 'warning' },
  'photo-missing': { label: 'Photo missing', tone: 'warning' },
  'after-time': { label: 'After the last time', tone: 'warning' },
  'sent-later': { label: 'Sent later', tone: 'default' },

  waiting: { label: 'Waiting', tone: 'default' },
  approved: { label: 'Approved', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'default' },
  'phone-signed-out': { label: 'Signed out', tone: 'default' },

  'setup-done': { label: 'Done', tone: 'success' },
  'setup-missing': { label: 'Missing', tone: 'danger' },
  'setup-look': { label: 'Worth a look', tone: 'warning' },

  'run-draft': { label: 'Draft', tone: 'default' },
  'run-review': { label: 'In review', tone: 'info' },
  'run-approved': { label: 'Approved', tone: 'primary' },
  'run-paid': { label: 'Paid', tone: 'success' },
} as const satisfies Record<string, { label: string; tone: HrTone }>;

export type StatusName = keyof typeof STATUS;

/** A newer server can send something that this build has no word for. */
export const SOMETHING_NEW = 'Something new';
export const statusWord = (status: StatusName | undefined): string => (status && STATUS[status]?.label) ?? SOMETHING_NEW;
export const statusTone = (status: StatusName | undefined): HrTone => (status && STATUS[status]?.tone) ?? 'default';
