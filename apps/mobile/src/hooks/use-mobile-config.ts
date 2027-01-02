import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { settings as settingsContract } from '@/contracts/start';
import { checked } from '@/lib/answer-check';
import { ownerOf } from '@/lib/auth/session-rules';
import { unwrapData } from '@/lib/envelope';
import { inShop } from '@/lib/in-shop';
import type { MePlan } from '@/lib/plan-facts';
import { readTagged } from '@/lib/settings-tag';
import { shopHeader, shopKey, type ShopChoice } from '@/lib/working-shop';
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
  /** Whether this sign-in may invite somebody, give a role and switch somebody on. Only for people who look after the users. */
  mayChangeLogins?: boolean;
  /** Whether this person can look a GSTIN up on the GST portal. Absent: not. */
  gstPortal?: boolean;
};
function isSettings(value: unknown): value is MobileConfig {
  const modules = (value as Partial<MobileConfig> | null | undefined)?.modules;
  return !!modules && typeof modules === 'object';
}

/**
 * The settings of this person in the shop that they work in. The shop is named here, and not by the request client: they can have changed it before
 * the request goes out, and the answer stands under the shop it was asked for. With the tag of the last answer the server sends them only when
 * something in them is another thing, also a right, the plan or a section that is switched off.
 */
export function fetchMobileConfig(user: AuthUser, choice: ShopChoice | null): Promise<MobileConfig> {
  return readTagged(`${ownerOf(user)}:${shopKey(user, choice) ?? ''}`, async (tag) => {
    const { status, data, headers } = await api.get('/me/config', {
      headers: { ...inShop(shopHeader(user, choice)), ...(tag ? { 'If-None-Match': tag } : {}) },
      // Not changed.
      validateStatus: (code) => code === 304 || (code >= 200 && code < 300),
    });
    // "Not changed" has nothing in it.
    if (status !== 304) checked(settingsContract, data);
    const settings = unwrapData<unknown>(data);
    const etag: unknown = headers?.etag;
    return { isSame: status === 304, settings: isSettings(settings) ? settings : null, tag: typeof etag === 'string' ? etag : null };
  });
}

/** They hang on the person, the company, and the shop that the request names, or else the person's own. The company stands last: the shop is read from its place (lib/warehouse-queue). */
export const mobileConfigKey = (user: AuthUser | null, choice: ShopChoice | null) => ['mobile-config', user?.id, shopKey(user, choice), user?.companyId ?? null] as const;

/** A section that is switched off closes within this time, or at once when the app is opened again. */
const ASKED_EVERY_MS = 5 * 60_000;

/** `passive`: reads the settings without adding its own timer (page gates and switches: the screens below ask again). */
export function useMobileConfig({ passive = false }: { passive?: boolean } = {}) {
  const user = useAuthStore((state) => state.user);
  const choice = useWorkingShopStore((state) => choiceOf(state, user));
  return useQuery({
    queryKey: mobileConfigKey(user, choice),
    queryFn: () => {
      if (!user) throw new Error('Nobody is signed in');
      return fetchMobileConfig(user, choice);
    },
    enabled: !!user,
    // Every page that opens looks at them, which is no reason to ask again.
    staleTime: ASKED_EVERY_MS,
    refetchInterval: passive ? false : ASKED_EVERY_MS,
    // The app comes back to the front (lib/query-lifecycle).
    refetchOnWindowFocus: 'always',
    retry: false,
  });
}
