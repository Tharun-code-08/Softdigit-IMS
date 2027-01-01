/** The logins of the staff in the HR phone app, as the server sends them (the website's hooks/use-staff-logins). */

/** OTHER_LOGIN: the employee signs in with a paid login of the company. */
export type StaffLoginState = 'NOT_INVITED' | 'INVITED' | 'EXPIRED' | 'JOINED' | 'BLOCKED' | 'OTHER_LOGIN';
export type StaffLoginProblem = 'NUMBER_MISSING' | 'NUMBER_WRONG' | 'NUMBER_USED_TWICE' | 'BIRTH_DATE_MISSING';

export type StaffLogin = {
  employeeId: string;
  name: string;
  phone: string | null;
  state: StaffLoginState;
  problems: StaffLoginProblem[];
  /** False for somebody who has left or is archived. */
  working: boolean;
  /** The number was changed after inviting, so the invitation or login still opens with the old one. */
  numberChanged: boolean;
  /** False until the person has signed in once with an SMS code. */
  numberProven: boolean;
  invitedAt: string | null;
  expiresAt: string | null;
  joinedAt: string | null;
  /** A new phone that nobody has approved yet. */
  phoneWaiting: boolean;
};

/** A phone somebody used the HR app on. At most one of a person is APPROVED. */
export type StaffPhone = {
  id: string;
  name: string | null;
  state: 'APPROVED' | 'WAITING' | 'REMOVED';
  firstSeenAt: string;
  lastSeenAt: string;
};

export type InviteResult = { employeeId: string; result: 'INVITED' | 'NUMBER_UPDATED' } | { employeeId: string; result: 'NOT_INVITED'; reason: string; message: string };

/** `qrCodeDataUrl` holds the same code for the phone app's camera; null when the server could not draw it. */
export type OneTimeCode = { code: string; phone: string; validForSeconds: number; qrCodeDataUrl: string | null };

export type StaffLoginAction = 'cancel' | 'block' | 'unblock' | 'reset';
