import type { HrClosedState, HrTwoStep } from '@/lib/hr/hr-door';

/**
 * What stands in place of HR while it is closed: why, what to do, and the buttons that do it in this app. The website's
 * screens (features/hr/door/LockScreen), in the words and steps of the phone. Pure rules, tested in door-screens.test.ts.
 */
export type DoorAction = 'sign-out' | 'set-up-two-step' | 'turn-off-two-step' | 'new-password' | 'check-again' | 'open-website';

export const DOOR_ACTION_LABELS: Record<DoorAction, string> = {
  'sign-out': 'Sign out',
  'set-up-two-step': 'Set up two-step verification',
  'turn-off-two-step': 'Turn off two-step verification',
  'new-password': 'Choose a new password',
  'check-again': 'Check again',
  'open-website': 'Open the website',
};

/** `actions`: the next step first. */
export type DoorScreen = { title: string; text: string; steps: string[]; actions: DoorAction[] };
/** `twoStep` is null while the server has not said how this person confirms a sign-in. */
export type DoorPerson = { isOwner: boolean; hasEmail: boolean; twoStep: Pick<HrTwoStep, 'app'> | null };

const OTHER_WAY = 'Sign in with your number, tap “Use another method” and enter the code from your authenticator app.';
const OWN_SIGN_IN = 'If you signed in with Google or with your number, sign out and sign in with your email and password.';
const ONCE_MORE = 'Sign out, sign in once more, and open HR.';

function otherSignIn({ hasEmail, twoStep }: DoorPerson): string[] {
  const withApp = twoStep?.app === true;
  if (hasEmail) {
    return [
      'Sign out.',
      'Sign in with your email and password, or with Google. No password yet? Tap “Forgot password?” there.',
      ...(withApp ? [`Or: ${OTHER_WAY}`] : []),
      'Open HR.',
    ];
  }
  return withApp ? ['Sign out.', OTHER_WAY, 'Open HR.'] : ['Your login has no email address. Ask SoftDigit support to add yours.', 'Then sign out, and sign in with it.'];
}

export function doorScreen(state: HrClosedState, person: DoorPerson): DoorScreen {
  switch (state) {
    case 'SIGN_IN_AGAIN':
      return {
        title: 'Sign in once more',
        text: 'HR opens after a new sign-in with two-step verification.',
        steps: ['Sign out.', person.hasEmail ? 'Sign in with your email and password, or with Google.' : 'Sign in again.', 'Enter your two-step code, and open HR.'],
        actions: ['sign-out'],
      };
    case 'OTHER_SIGN_IN_REQUIRED':
      return {
        title: 'Sign in another way',
        text: 'You signed in with your mobile number. HR needs a sign-in that does not use that number twice.',
        steps: otherSignIn(person),
        actions: ['sign-out'],
      };
    case 'TWO_STEP_REQUIRED':
      return {
        title: 'HR needs two-step verification',
        text: 'HR holds salaries and bank details, so a password alone is not enough.',
        // The Owner's counts from any sign-in, everybody else's only from one with their own password.
        steps: [...(person.isOwner ? [] : [OWN_SIGN_IN]), 'Turn on two-step verification with an authenticator app.', ONCE_MORE],
        actions: ['set-up-two-step', 'sign-out'],
      };
    case 'OWN_PASSWORD_REQUIRED':
      return {
        title: 'Choose your own password first',
        text: 'You can see salaries, so this login has to be yours alone. You do this once.',
        steps: ['Tap “Choose a new password”. We send a code to your email.', 'Enter the code and a new password. You are then signed in with it.', 'Open HR again. It says what comes next.'],
        actions: ['new-password', 'sign-out'],
      };
    case 'NEW_TWO_STEP_REQUIRED': {
      // The codes of somebody without an authenticator app go to their mobile, and this app cannot turn those off.
      const here = person.twoStep?.app !== false;
      return {
        title: 'Set up two-step verification again',
        text: 'You can see salaries, so two-step verification has to be set up by you, after you chose your own password. You do this once.',
        steps: here
          ? [OWN_SIGN_IN, 'Turn two-step verification off, and then on again.', ONCE_MORE]
          : ['On the website, sign in with your email and password.', 'In your account settings, turn two-step verification off, and then on again.', `Back in this app: ${ONCE_MORE.charAt(0).toLowerCase()}${ONCE_MORE.slice(1)}`],
        actions: [here ? 'turn-off-two-step' : 'open-website', 'sign-out'],
      };
    }
    case 'EMAIL_REQUIRED':
      return {
        title: 'Your login has no email address',
        text: 'HR needs one. Ask the Owner to add your email address to your login, then check again.',
        steps: [],
        actions: ['check-again'],
      };
    case 'WEBSITE_ONLY':
      return { title: 'HR works on the website', text: 'HR on the phone is not available yet. Use the website.', steps: [], actions: ['open-website'] };
  }
}
