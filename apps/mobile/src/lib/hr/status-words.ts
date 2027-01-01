/** The words for how a day or a check-in stands, from the website's features/hr/ui/status: those this app shows so far. */
const WORDS = {
  present: 'Present',
  absent: 'Absent',
  leave: 'On leave',
  'unpaid-leave': 'Unpaid leave',
  'day-off': 'Day off',
  holiday: 'Holiday',
  in: 'In',
  'not-in': 'Not in',
  'starts-later': 'Starts later',
  'not-checked-out': 'Not checked out',
  'not-complete': 'Not complete',
  'no-shift': 'No shift',
  'to-be-marked': 'To be marked by HR',
  'no-attendance': 'No attendance',
  'still-to-come': 'Still to come',

  outside: 'Outside the shop',
  'no-location': 'No location',
  'poor-location': 'Location not exact',
  'fake-location': 'Fake location',
  'time-not-sure': 'Time not sure',
  'new-phone': 'New phone',
  'not-by-phone': 'Does not check in by phone',
  'face-different': 'Face does not match',
  'face-not-checked': 'Face not checked',
  'face-not-registered': 'Face not registered',
  'photo-missing': 'Photo missing',
  'after-time': 'After the last time',
  'sent-later': 'Sent later',
} as const;

export type StatusName = keyof typeof WORDS;

/** A newer server can send something that this build has no word for. */
export const SOMETHING_NEW = 'Something new';
export const statusWord = (status: StatusName | undefined): string => (status && WORDS[status]) ?? SOMETHING_NEW;
