import type { NoticeKind } from './my-notices';

/**
 * What a locked phone shows of a notice: a fixed phrase for its kind. Not the words of the notice itself: they have dates and
 * names of other people. The app shows those after it is opened.
 *
 * SECURITY is about the login or the account for the pay and comes at any hour. So does what is about the OWN request or
 * shift. The REST waits for the morning.
 */
type Phrase = { title: string; about: 'SECURITY' | 'OWN' | 'REST' };

export const PUSHES: Record<NoticeKind, Phrase> = {
  BANK_ACCOUNT: { title: 'Your bank details were changed', about: 'SECURITY' },
  NEW_NUMBER: { title: 'Your mobile number was changed', about: 'SECURITY' },
  SIGN_IN_CODE: { title: 'A sign-in code was made for you', about: 'SECURITY' },
  NEW_PHONE: { title: 'Your login was used on a new phone', about: 'SECURITY' },

  APPROVED: { title: 'Your correction was approved', about: 'OWN' },
  REJECTED: { title: 'Your correction was rejected', about: 'OWN' },
  LEAVE_APPROVED: { title: 'Your leave was approved', about: 'OWN' },
  LEAVE_REJECTED: { title: 'Your leave was rejected', about: 'OWN' },
  LEAVE_BY_HR: { title: 'Your leave was changed', about: 'OWN' },
  LEAVE_COUNTED_AGAIN: { title: 'Your leave was counted again', about: 'OWN' },
  PERMISSION_APPROVED: { title: 'Your permission was approved', about: 'OWN' },
  PERMISSION_REJECTED: { title: 'Your permission was rejected', about: 'OWN' },
  PERMISSION_BY_HR: { title: 'Your permission was changed', about: 'OWN' },
  PERMISSION_COUNTED_AGAIN: { title: 'Your permission was counted again', about: 'OWN' },
  REQUEST_MOVED: { title: 'Somebody else decides about your request now', about: 'OWN' },
  SHIFT_CHANGED: { title: 'Your shift or weekly off was changed', about: 'OWN' },

  DAY_CHANGED: { title: 'A day of yours was changed', about: 'REST' },
  CHECK_IN_REJECTED: { title: 'A check-in of yours was rejected', about: 'REST' },
  CHECK_IN_ACCEPTED: { title: 'A check-in of yours was accepted', about: 'REST' },
  DAY_CLOSED: { title: 'A day of yours was closed automatically', about: 'REST' },
  DAY_NOT_COMPLETE: { title: 'A day of yours is not complete', about: 'REST' },
  MARKED_ABSENT: { title: 'You were marked absent', about: 'REST' },
  CHECKED_IN_LATE: { title: 'You checked in late', about: 'REST' },
  LEAVE_BALANCE: { title: 'Your days of leave were changed', about: 'REST' },
  TEAM_REQUEST: { title: 'A request waits for you', about: 'REST' },
  TEAM_REMINDER: { title: 'A request still waits for you', about: 'REST' },
  TEAM_DECIDED: { title: 'A request was decided in your place', about: 'REST' },
  CHECK_IN_RULE: { title: 'How you check in was changed', about: 'REST' },
  WORK: { title: 'Your work details were changed', about: 'REST' },
  // Somebody else can read a locked phone, so it does not say that a person leaves.
  LAST_DAY: { title: 'Your work details were changed', about: 'REST' },
  PHONE_APPROVED: { title: 'Your new phone was approved', about: 'REST' },
};

export const SEVERAL = 'You have new notices';
export const OPEN = 'Open the HR app to see it.';
