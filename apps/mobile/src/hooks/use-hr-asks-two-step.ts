import { useQueryClient } from '@tanstack/react-query';
import { mobileConfigKey, type MobileConfig } from '@/hooks/use-mobile-config';
import { useHrDoor } from '@/lib/hr/hr-door';
import { hrAsksTwoStep } from '@/lib/hr/two-step-for-hr';
import { useAuthStore } from '@/store/authStore';
import { choiceOf, useWorkingShopStore } from '@/store/workingShopStore';

/** Whether to say which two-step opens HR. It asks the server for nothing: while the set-up is still to be done, the settings are refused. */
export function useHrAsksTwoStep(): boolean {
  const user = useAuthStore((s) => s.user);
  const access = useHrDoor((s) => s.access);
  const choice = useWorkingShopStore((s) => choiceOf(s, user));
  const settings = useQueryClient().getQueryData<MobileConfig>(mobileConfigKey(user, choice));
  return hrAsksTwoStep(user, access, settings?.apps);
}
