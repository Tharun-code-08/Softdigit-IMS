import { useCallback, useMemo } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/lib/permissions';
import { usePhoneOff } from '@/hooks/use-phone-switches';
import { phoneApp, section, type PhoneAppId, type PhoneLink } from '@/lib/apps/manifest';
import { linkVisible, otherApps, redirectFrom, usableApps } from '@/lib/apps/resolve';
import { setLastApp } from '@/lib/apps/last-app';

/** The apps this person can open on the phone (mobile 2.1), from `/me/config`. */
export function useUsableApps(): PhoneAppId[] {
  const config = useMobileConfig();
  return useMemo(() => usableApps(config.data), [config.data]);
}

/** A link filter: module usable, not switched off for phones, permission held. */
export function useLinkFilter(): (link: PhoneLink) => boolean {
  const config = useMobileConfig();
  const user = useAuthStore((s) => s.user);
  const phoneOff = usePhoneOff();
  return (link) => linkVisible(link, { config: config.data, can: (p) => hasPermission(user, p), phoneOff });
}

/** The visible links of one section of an app. */
export function useSectionLinks(app: PhoneAppId, sectionId: string): PhoneLink[] {
  const visible = useLinkFilter();
  return (section(app, sectionId)?.links ?? []).filter(visible);
}

/** Opens another app: remembered as this person's app on this phone (approved choice 1). */
export function switchApp(app: PhoneAppId): void {
  const user = useAuthStore.getState().user;
  if (user) void setLastApp(user.id, app);
  router.replace(phoneApp(app).homeRoute);
}

/**
 * For each app shell: remembers it as the app in use, and sends someone who can't use it to one
 * they can (for example a person with Accounting only, the first time). Only while the shell is in
 * front: a page opened over it (a tapped notification's record) is not swept away.
 */
export function useAppShell(app: PhoneAppId): void {
  const user = useAuthStore((s) => s.user);
  const config = useMobileConfig();
  useFocusEffect(
    useCallback(() => {
      if (!config.data) return;
      const to = redirectFrom(app, usableApps(config.data));
      if (to) router.replace(phoneApp(to).homeRoute);
      else if (user) void setLastApp(user.id, app);
    }, [app, config.data, user]),
  );
}

export function useOtherApps(current: PhoneAppId): PhoneAppId[] {
  const usable = useUsableApps();
  return otherApps(current, usable);
}
