/** The window that asks for the code of HR: its words. The website's features/hr/door/CodeForm and HrDoor. The rules are those of every code. */
import { companyToday, timeOn } from '@/lib/hr/clock';
import { CODE_WORDS } from '@/lib/one-time-code';

export { codeProblem, codeQuestion, firstChannel, firstMethod, mayType, NO_CODE_PROBLEM, secondsLeft, sendAgainText, sentJustNow } from '@/lib/one-time-code';

export const CODE_TEXT = {
  ...CODE_WORDS,
  title: 'Type your code',
  subtitle: 'This step needs a new code. After it, the step goes on by itself.',
  submit: 'Go on',
  cancel: 'Cancel',
  lockedTitle: 'Your login is locked for a while',
};

export const lockedText = (until: number, now: number) => `There were too many wrong codes. Try again after ${timeOn(companyToday(new Date(now)), new Date(until).toISOString())}.`;
