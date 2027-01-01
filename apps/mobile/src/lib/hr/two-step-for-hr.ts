import type { HrAccess } from '@/lib/hr/hr-door';
import { holdsHrRight, type HrRight } from '@/lib/hr/hr-rights';
import type { TwoStepMode, TwoStepStatus } from '@/lib/two-step-rules';
import type { AuthUser } from '@/store/authStore';

/**
 * Which kind of two-step verification opens HR, said where the person sets it up. HR opens after a sign-in with a second step
 * that is newer than the set-up, and a mobile number with a code to the same number counts as one step. The server decides
 * (its hr-door.service). Pure rules, tested in two-step-for-hr.test.ts.
 */

/** Given by the Owner alone; whoever holds one passes the same door as HR. */
const GIVEN_BY_THE_OWNER: readonly HrRight[] = ['employee:private', 'payroll:read', 'payroll:manage', 'attendance:private'];

type Login = Pick<AuthUser, 'role' | 'permissions' | 'isHr'> | null | undefined;
/**
 * Whether HR asks this login for two-step. The server says so once HR was opened; before that it goes by who the person is,
 * and by the apps they can open where those are known.
 */
export function hrAsksTwoStep(user: Login, access: Pick<HrAccess, 'applies'> | null, apps?: readonly { id: string; usable: boolean }[]): boolean {
  if (access) return access.applies;
  if (apps && !apps.some(({ id, usable }) => id === 'hr' && usable)) return false;
  return user?.role === 'OWNER' || user?.isHr === true || GIVEN_BY_THE_OWNER.some((right) => holdsHrRight(user, right));
}

/** Before a way is chosen. Without an email address the mobile number is the only way to sign in. */
export const hrWaysText = (hasEmail: boolean): string =>
  hasEmail
    ? 'For HR, an authenticator app works with every way you sign in. Codes to your mobile open HR only when you sign in with your email and password or with Google, not with your mobile number.'
    : 'For HR, use an authenticator app. You sign in with your mobile number, and a code to the same number does not open HR.';

/** As two-step stands now, or will stand after the step. */
export function hrTwoStepText({ mobile, app }: Pick<TwoStepStatus, 'mobile' | 'app'>, hasEmail: boolean): string {
  if (!mobile && !app) return `HR opens only with two-step verification. ${hrWaysText(hasEmail)}`;
  if (!mobile) return 'The authenticator app opens HR with every way you sign in.';
  if (app) return 'If you sign in with your mobile number, use the authenticator app as the second step: a code to the same number does not open HR.';
  return hasEmail
    ? 'These codes open HR when you sign in with your email and password or with Google. If you sign in with your mobile number, HR stays closed until you add an authenticator app.'
    : 'These codes do not open HR, because you sign in with the same mobile number. Add an authenticator app for it.';
}

/** HR wants a sign-in from after the set-up. An app beside mobile codes is no new set-up. */
export const closesHr = (mode: TwoStepMode, { enabled }: Pick<TwoStepStatus, 'enabled'>): boolean => mode === 'mobile' || mode === 'change-number' || (mode === 'app' && !enabled);

type Person = { hasEmail: boolean; isOwner: boolean };
type Stands = Pick<TwoStepStatus, 'enabled' | 'app'>;

/** How HR opens again after a step that closes it, by the ways that are on then. */
function howToOpenHr(mode: TwoStepMode, { app }: Stands, hasEmail: boolean): string {
  if (mode === 'app') return 'To open HR, sign out and sign in once more.';
  if (app) return 'To open HR, sign out and sign in once more. If you sign in with your mobile number, use the authenticator app as the second step.';
  return hasEmail
    ? 'To open HR, sign out and sign in once more with your email and password or with Google, not with your mobile number.'
    : 'HR does not open with these codes alone, because you sign in with the same mobile number. Add an authenticator app for it, then sign out and sign in once more.';
}

/** Said once a step is done that closes HR, else null. Two-step set up in another sign-in than one with the own password does not count for HR, except the Owner's. */
export function hrAfterText(mode: TwoStepMode, status: Stands, { hasEmail, isOwner }: Person): string | null {
  if (!closesHr(mode, status)) return null;
  return `${howToOpenHr(mode, status, hasEmail)}${isOwner ? '' : ' If HR then asks you to set it up again, do that while you are signed in with your email and password.'}`;
}

const OWN_SIGN_IN_FIRST = ' Do this while you are signed in with your email and password, or HR asks you to set it up again.';

/** What a step changes for HR, said before it is done. Null when nothing does, and for what `choose` has said already. */
export function hrStepText(mode: TwoStepMode, status: Stands, { hasEmail, isOwner }: Person): string | null {
  const ownFirst = isOwner ? '' : OWN_SIGN_IN_FIRST;
  switch (mode) {
    case 'choose':
      return `${hrWaysText(hasEmail)}${ownFirst}`;
    case 'remove-app':
      return hrTwoStepText({ mobile: true, app: false }, hasEmail);
    case 'off':
      return 'HR closes with it, and opens again only after you turn it on and sign in once more.';
    case 'mobile':
    case 'change-number':
      return status.enabled ? `HR closes with this change. ${howToOpenHr(mode, status, hasEmail)}${ownFirst}` : null;
    default:
      return null;
  }
}
