/**
 * What a sign-in passed its two-step check with, kept on the sign-in (sessions.second_step).
 * `same_phone`: the sign-in began with the mobile number and the code went to that number too.
 */
export const SECOND_STEPS = ['app', 'backup', 'phone', 'same_phone'] as const;
export type SecondStep = (typeof SECOND_STEPS)[number];

export function secondStepOf(passed: { usingBackupCode: boolean; useApp: boolean; numberProven: boolean }): SecondStep {
  if (passed.usingBackupCode) return 'backup';
  if (passed.useApp) return 'app';
  return passed.numberProven ? 'same_phone' : 'phone';
}
