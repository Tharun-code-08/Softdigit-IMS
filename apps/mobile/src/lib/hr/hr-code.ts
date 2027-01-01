import { create } from 'zustand';
import { lockShowing } from '@/lib/auth/app-lock-rules';
import { isDoorClosed, useHrDoor } from '@/lib/hr/hr-door';
import { hrIdentity } from '@/lib/hr/who';
import { useAuthStore } from '@/store/authStore';
import { useLockStore } from '@/store/lockStore';

/**
 * The steps of HR that wait for a 6-digit code (HR_CODE_REQUIRED). One window serves every request that waits for it
 * (components/hr/HrCodeWindow), and a code counts for five minutes: the server lets the next steps through without asking.
 * It knows neither the API nor any page.
 */

/** In place of the server's sentence, which sends the person to the place where they have just been. The website's words. */
export const NO_CODE_TYPED = 'This step was not done, because no code was typed.';

/** What is noted on a request when it is sent: who sent it, and how many codes the server had taken by then. */
export type HrCodeMark = { whose: string; typed: number };

const whoIsHere = () => hrIdentity(useAuthStore.getState().user);

/** How many codes the server has taken since the app was opened. */
let typed = 0;
export const hrCodeMark = (): HrCodeMark => ({ whose: whoIsHere(), typed });

/** `asked`: a step waits for a code, so the window is open. */
export const useHrCodeAsked = create<{ asked: boolean }>()(() => ({ asked: false }));

type Waiting = { promise: Promise<boolean>; answer: (goesOn: boolean) => void };
let waiting: Waiting | null = null;

/** True once the server has taken a code, so that the request can be sent again. False when nobody will type one. */
export function askForHrCode({ whose, typed: sentAt }: HrCodeMark): Promise<boolean> {
  // A step for one workspace never goes on in another one, nor for somebody else.
  if (whose !== whoIsHere() || isDoorClosed()) return Promise.resolve(false);
  // Somebody typed a code while this request was on its way.
  if (sentAt < typed) return Promise.resolve(true);
  if (lockShowing(useLockStore.getState())) return Promise.resolve(false);
  if (!waiting) {
    let answer: Waiting['answer'] = () => undefined;
    const promise = new Promise<boolean>((resolve) => {
      answer = resolve;
    });
    waiting = { promise, answer };
    useHrCodeAsked.setState({ asked: true });
  }
  return waiting.promise;
}

function settle(goesOn: boolean): void {
  const served = waiting;
  waiting = null;
  if (!served) return;
  useHrCodeAsked.setState({ asked: false });
  served.answer(goesOn);
}

/** The server has taken a code: every step that waits goes on. */
export function hrCodeTaken(): void {
  typed += 1;
  settle(true);
}

/** Nobody will type a code for what waits: the steps end, and their pages say so. */
export const giveUpHrCode = (): void => settle(false);

// Not when the app only goes to the background: people leave it to read the message or the authenticator app.
useLockStore.subscribe((state) => {
  if (waiting && lockShowing(state)) giveUpHrCode();
});
useHrDoor.subscribe(() => {
  if (waiting && isDoorClosed()) giveUpHrCode();
});
useAuthStore.subscribe((now, before) => {
  if (waiting && hrIdentity(now.user) !== hrIdentity(before.user)) giveUpHrCode();
});
