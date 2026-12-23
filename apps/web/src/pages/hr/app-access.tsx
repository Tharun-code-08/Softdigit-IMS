import { Badge, type BadgeProps } from '@/components/ui/badge';
import type { StaffLoginProblem, StaffLoginState } from '@/hooks/use-staff-logins';

const ACCESS: Record<StaffLoginState, { label: string; variant: BadgeProps['variant'] }> = {
  NOT_INVITED: { label: 'Not invited', variant: 'secondary' },
  INVITED: { label: 'Invited', variant: 'info' },
  EXPIRED: { label: 'Invitation ended', variant: 'warning' },
  JOINED: { label: 'Using the app', variant: 'success' },
  BLOCKED: { label: 'Blocked', variant: 'destructive' },
  OTHER_LOGIN: { label: 'Uses another login', variant: 'outline' },
};

export function AppAccessBadge({ state }: { state: StaffLoginState }) {
  return <Badge variant={ACCESS[state].variant} className="whitespace-nowrap">{ACCESS[state].label}</Badge>;
}

export const PROBLEM_TEXT: Record<StaffLoginProblem, string> = {
  NUMBER_MISSING: 'There is no mobile number. Add it first.',
  NUMBER_WRONG: 'The mobile number is not a valid Indian mobile number.',
  NUMBER_USED_TWICE: 'Another employee has the same mobile number. One number opens one login.',
  BIRTH_DATE_MISSING: 'The date of birth is missing. The app works without it, but the registers need it.',
};
