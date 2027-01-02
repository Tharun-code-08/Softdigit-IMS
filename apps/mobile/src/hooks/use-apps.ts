import { useCallback, useMemo } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/lib/permissions';
import { usePhoneOff } from '@/hooks/use-phone-switches';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useServerCan } from '@/hooks/use-server-can';
import { jobsFor, type Job, type JobApp } from '@/lib/apps/jobs';
import { linkOf, phoneApp, section, type PhoneAppId, type PhoneLink, type PhoneSection } from '@/lib/apps/manifest';
import { linkVisible, mayCreate, mayOpen, otherApps, redirectFrom, usableApps, type LinkContext } from '@/lib/apps/resolve';
import { setLastApp } from '@/lib/apps/last-app';
import { holdsHrRight, isHrRight } from '@/lib/hr/hr-rights';
import { worksOnlyForHr } from '@/lib/hr/who';

/** The apps this person can open on the phone (mobile 2.1), from `/me/config`. */
export function useUsableApps(): PhoneAppId[] {
  const config = useMobileConfig({ passive: true });
  const hrAlone = useAuthStore((s) => worksOnlyForHr(s.user));
  const visible = useLinkFilter();
  return useMemo(() => usableApps(config.data, { hrAlone, visible }), [config.data, hrAlone, visible]);
}

/** Who looks at the links, and what is switched on for them. */
function useLinkContext(): LinkContext {
  const config = useMobileConfig().data;
  const user = useAuthStore((s) => s.user);
  const phoneOff = usePhoneOff();
  return useMemo(() => ({ config, can: (permission: string) => (isHrRight(permission) ? holdsHrRight(user, permission) : hasPermission(user, permission)), phoneOff }), [config, user, phoneOff]);
}

/** A link filter: module usable, not switched off for phones, permission held. */
export function useLinkFilter(): (link: PhoneLink) => boolean {
  const now = useLinkContext();
  return useCallback((link: PhoneLink) => linkVisible(link, now), [now]);
}

/** Whether somebody may make a new one in this list, by the id of its link: the "New" of the list, as the "+" offers it. Never once the plan has ended. */
export function useCanMake(linkId: string): boolean {
  const now = useLinkContext();
  const isReadOnly = useReadOnlyPlan();
  const link = linkOf(linkId);
  return !isReadOnly && link !== undefined && mayCreate(link, now);
}

/** Whether a page opens for this person, by the id of the link that it belongs to and the rights of which any one is enough. */
export function useMayOpen(): (linkId: string, rights: readonly string[]) => boolean {
  const now = useLinkContext();
  return useCallback((linkId: string, rights: readonly string[]) => {
    const link = linkOf(linkId);
    return link !== undefined && mayOpen(link, rights, now);
  }, [now]);
}

/** What this person can make new in an app. None once the plan has ended, as every one of them makes something. */
export function useJobs(app: JobApp): Job[] {
  const now = useLinkContext();
  const isReadOnly = useReadOnlyPlan();
  const listsUnpaid = useServerCan('unpaid-bills');
  return useMemo(() => (isReadOnly ? [] : jobsFor(app, { mayMake: (link) => mayCreate(link, now), listsUnpaid })), [app, now, isReadOnly, listsUnpaid]);
}

/** The visible links of one section of an app. */
export function useSectionLinks(app: PhoneAppId, sectionId: string): PhoneLink[] {
  const visible = useLinkFilter();
  return (section(app, sectionId)?.links ?? []).filter(visible);
}

/** The groups of the tab "Documents", each with the lists that this person may open. */
export function useDocumentGroups(): PhoneSection[] {
  const isVisible = useLinkFilter();
  return useMemo(
    () => phoneApp('inventory').sections.filter(({ tab }) => tab === 'documents').map((group) => ({ ...group, links: group.links.filter(isVisible) })).filter(({ links }) => links.length > 0),
    [isVisible],
  );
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
  const loaded = !!useMobileConfig({ passive: true }).data;
  const usable = useUsableApps();
  useFocusEffect(
    useCallback(() => {
      if (!loaded) return;
      const to = redirectFrom(app, usable);
      if (to) router.replace(phoneApp(to).homeRoute);
      else if (user) void setLastApp(user.id, app);
    }, [app, loaded, usable, user]),
  );
}

export function useOtherApps(current: PhoneAppId): PhoneAppId[] {
  const usable = useUsableApps();
  return otherApps(current, usable);
}
