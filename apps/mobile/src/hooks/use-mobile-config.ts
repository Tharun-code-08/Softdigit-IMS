import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import type { MePlan } from '@/lib/plan-facts';
import { shopKey, type ShopChoice } from '@/lib/working-shop';
import { useAuthStore, type AuthUser } from '@/store/authStore';
import { choiceOf, useWorkingShopStore } from '@/store/workingShopStore';

/** `blockedBy` / `requiredPlan` say why a module is not usable (plan, config, role, permission). */
export type MobileConfig = {
  version: number;
  modules: Record<string, { usable: boolean; label: string; blockedBy?: string | null; requiredPlan?: string | null; config: Record<string, unknown> }>;
  /** The apps (Inventory, Accounting, …) this person can open; the phone shows Inventory and Accounting (2.1). */
  apps?: Array<{ id: string; title: string; usable: boolean }>;
  /** The workspace's display settings; `currency` is its accounting currency, `timeZone` the clocks it works by. */
  regional?: { currency?: string | null; timeZone?: string | null };
  /** Sections of the phone app switched off for this build (see lib/phone-switches). */
  phoneOff?: string[];
  /** The kind of business the company is set up as ("guest-house"). */
  businessTemplate?: string | null;
  /** The workspace's plan, said in words only (lib/plan-facts). Left out of comparisons of the settings. */
  plan?: MePlan | null;
  /** What this server can do that an older one cannot; asked through useServerCan. None from an older server. */
  serverCan?: string[];
};
export async function fetchMobileConfig(): Promise<MobileConfig> {
  return unwrapData<MobileConfig>((await api.get('/me/config')).data);
}
/** The settings hang on the shop that the request names, or else on the person's own. */
export const mobileConfigKey = (user: AuthUser | null, choice: ShopChoice | null) => ['mobile-config', user?.id, shopKey(user, choice)] as const;
/** `passive`: reads the settings without adding its own timer (page gates and switches: the screens below poll). */
export function useMobileConfig({ passive = false }: { passive?: boolean } = {}) {
  const user = useAuthStore((state) => state.user);
  const choice = useWorkingShopStore((state) => choiceOf(state, user));
  // Mobile P15: refreshed when the app comes back to the front (React Query's focus, wired to the
  // app state in query-lifecycle) and every 60 s, instead of every 5 s.
  return useQuery({ queryKey: mobileConfigKey(user, choice), queryFn: fetchMobileConfig, enabled: !!user, staleTime: 30_000, refetchInterval: passive ? false : 60_000, refetchOnWindowFocus: 'always', retry: false });
}
