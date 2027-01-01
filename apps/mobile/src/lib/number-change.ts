import { hrStepText } from '@/lib/hr/two-step-for-hr';
import type { TwoStepStatus } from '@/lib/two-step-rules';

/**
 * What a change of the number on the account does beside signing in with it: codes that confirm a sign-in go to it, and HR hangs on them.
 * The server does all of this by itself; the page Settings › Mobile number says it before. Pure, tested in number-change.test.ts.
 */
type Ways = Pick<TwoStepStatus, 'enabled' | 'mobile' | 'app'>;
type Person = { hasEmail: boolean; isOwner: boolean };

/** `ways`: null when they could not be read. `person`: for somebody whom HR asks for two-step verification, else null. */
export function changeNumberText(ways: Ways | null, person: Person | null): string | null {
  if (ways === null) return person ? 'If your sign-in codes go to this number, they go to the new one from then on, and HR closes until you sign out and sign in once more.' : null;
  if (!ways.mobile) return null;
  return ['Your sign-in codes go to the new number from then on.', person ? hrStepText('change-number', ways, person) : null].filter(Boolean).join(' ');
}

/** Asked before the number is taken off. With both ways on, the authenticator app is the only one left; with mobile codes alone the server keeps the number. */
export function removeNumberText(ways: Ways | null, hasEmail: boolean): string {
  return [
    'It can no longer be used to sign in to your account.',
    ways?.mobile && ways.app ? 'Codes to your mobile stop too: the authenticator app becomes your only way to confirm a sign-in, so keep it safe.' : null,
    hasEmail ? 'Your email is told.' : null,
  ].filter(Boolean).join(' ');
}
