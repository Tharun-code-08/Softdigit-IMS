/** Who a login is in HR. Pure rules, tested in who.test.ts. */
type Login = { role?: string | null; isHr?: boolean; companyId?: string | null } | null | undefined;

/** Somebody who works for HR alone: the app opens HR, notifications and their own account for them, and nothing else. */
export function worksOnlyForHr(user: Login): boolean {
  return user?.role === 'STAFF' && user.isHr === true;
}

/**
 * A staff login that belongs in the separate HR app. `staffCompanyId` is the workspace in which the server said so while
 * this phone still knew an older role (store/accessStore). Never somebody who works for HR.
 */
export function keptToHrApp(user: Login, staffCompanyId: string | null): boolean {
  if (!user || user.isHr === true) return false;
  return user.role === 'STAFF' || (!!user.companyId && staffCompanyId === user.companyId);
}

/**
 * Whose HR this is: the person, the workspace and what they are there. When any of it changes, what the phone knew about
 * HR was about somebody else (hr-door.ts, hr-data.ts).
 */
export function hrIdentity(user: (NonNullable<Login> & { id?: string }) | null | undefined): string {
  return user ? [user.id, user.companyId, user.role, user.isHr === true].join('|') : '';
}

const FOR_HR_ALONE = new Set(['hr', 'notifications', 'settings']);

/** Whether a page of the signed-in app opens for somebody who works for HR alone, by the first part of its route. */
export function opensForHrAlone(routeName: string): boolean {
  return FOR_HR_ALONE.has(routeName.split('/')[0]);
}
