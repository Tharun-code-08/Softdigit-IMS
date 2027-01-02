import { useMobileConfig } from '@/hooks/use-mobile-config';
import { isReadOnlyPlan, type MePlan } from '@/lib/plan-facts';

/** The workspace's plan as `/me/config` last said it; undefined until it has loaded. */
export function usePlan(): MePlan | undefined {
  return useMobileConfig().data?.plan ?? undefined;
}

/** Whether the plan opens something beyond the modules, by the server's name for it. Never with an older server, which does not say so. */
export function usePlanHas(name: string): boolean {
  return usePlan()?.has?.includes(name) ?? false;
}

/** Nothing can be added or changed: the trial or the plan has ended, or it is paused. */
export function useReadOnlyPlan(): boolean {
  return isReadOnlyPlan(usePlan());
}
