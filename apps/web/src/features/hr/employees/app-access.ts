import type { StaffLoginProblem, StaffLoginState } from '@/hooks/use-staff-logins';
import type { StatusName } from '../ui/status';

export const APP_ACCESS: Record<StaffLoginState, StatusName> = {
  NOT_INVITED: 'not-invited',
  INVITED: 'invited',
  EXPIRED: 'invitation-ended',
  JOINED: 'using',
  BLOCKED: 'blocked',
  OTHER_LOGIN: 'other-login',
};

export const PROBLEM_TEXT: Record<StaffLoginProblem, string> = {
  NUMBER_MISSING: 'There is no mobile number. Add it first.',
  NUMBER_WRONG: 'The mobile number is not a valid Indian mobile number.',
  NUMBER_USED_TWICE: 'Another employee has the same mobile number. One number opens one login.',
  BIRTH_DATE_MISSING: 'The date of birth is missing. The app works without it, but the registers need it.',
};
