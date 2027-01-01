import { useMobileConfig } from '@/hooks/use-mobile-config';
import { isReadOnlyPlan, type MePlan } from '@/lib/plan-facts';

/** The workspace's plan as `/me/config` last said it; undefined until it has loaded. */
export function usePlan(): MePlan | undefined {
  return useMobileConfig().data?.plan ?? undefined;
}

/** Nothing can be added or changed: the trial or the plan has ended, or it is paused. */
export function useReadOnlyPlan(): boolean {
  return isReadOnlyPlan(usePlan());
}
