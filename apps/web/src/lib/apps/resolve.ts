import type { MeConfig } from '@/api/me-config';
import { hasAnyPermission, hasPermission } from '@/lib/permissions';
import { isOrgAdminUser, isPlatformAdminUser } from '@/lib/roles';
import type { AuthUser } from '@/store/authStore';
import { APP_MANIFEST, SHARED_PATHS } from './manifest';
import type { AppId, AppLink, AppManifest, ResolvedApp, ResolvedLink } from './types';

/** Accounting books status as `/accounting/status` reports it; undefined while unknown. */
export type BooksStatus = 'NOT_SET_UP' | 'SETTING_UP' | 'ACTIVE' | undefined;

type LinkState = 'show' | 'locked' | 'hide';

/** Registry modules with `defaultEnabled: false`: hidden until `/me/config` says the tenant has them. */
const OFF_BY_DEFAULT = new Set(['accounting']);

/**
 * Whether one page shows for this user. With a `/me/config` response the server has
 * already applied business config, plan, role and permission to the link's module:
 * usable shows it, plan-blocked shows it locked (an upgrade prompt), anything else
 * hides it. Without a config (first paint, older API) the link's own permission gates
 * apply. Role and permission rules on the link itself always apply on top. A link that
 * also needs other modules (`alsoNeeds`) hides when one is switched off, and otherwise
 * locks when a plan leaves one out.
 */
export function linkState(link: AppLink, user: AuthUser | null | undefined, config?: MeConfig | null): LinkState {
  if (link.requirePlatformAdmin && !isPlatformAdminUser(user)) return 'hide';
  if (link.requireOrgAdmin && !isOrgAdminUser(user)) return 'hide';
  if (link.anyPermission && !hasAnyPermission(user, ...link.anyPermission)) return 'hide';
  // A page's own permission applies with or without a config: the module can be
  // usable while the page needs more (Admin pages share the always-on settings module).
  if (link.permission && !hasPermission(user, link.permission)) return 'hide';
  let state: LinkState = 'show';
  const mod = link.module && config ? config.modules[link.module] : undefined;
  if (mod && !mod.usable) {
    if (mod.blockedBy !== 'plan') return 'hide';
    state = 'locked';
  }
  // No config yet: modules that are off unless a tenant switches them on stay hidden.
  if (!mod && link.module && OFF_BY_DEFAULT.has(link.module)) return 'hide';
  // A further module the page needs: only the company's switch and the plan count, as on its API routes.
  for (const key of link.alsoNeeds ?? []) {
    const also = config?.modules[key];
    if (!also) {
      if (OFF_BY_DEFAULT.has(key)) return 'hide';
      continue;
    }
    if (also.usable || also.blockedBy === 'role' || also.blockedBy === 'permission') continue;
    if (also.blockedBy !== 'plan') return 'hide';
    state = 'locked';
  }
  return state;
}

/** The home page of an app: its first link the user can open. */
function homeOf(sections: ResolvedApp['sections']): string {
  return sections.flatMap((s) => s.links).find((l) => !l.locked)?.path ?? sections[0]?.links[0]?.path ?? '/';
}

/**
 * The apps this user may open, each with only the sections and links they can see.
 * An app is dropped when it has nothing to show, when the server says it is not
 * usable (`/me/config.apps`), or when it is for org admins and the user is not one.
 */
export function visibleApps(user: AuthUser | null | undefined, config?: MeConfig | null, books?: BooksStatus, manifest: AppManifest[] = APP_MANIFEST): ResolvedApp[] {
  const serverApps = config?.apps ? new Map(config.apps.map((a) => [a.id, a.usable])) : null;
  const out: ResolvedApp[] = [];
  for (const app of manifest) {
    if (app.requireOrgAdmin && !isOrgAdminUser(user)) continue;
    if (app.anyPermission && !app.anyPermission.some((p) => hasPermission(user, p))) continue;
    if (serverApps && serverApps.get(app.id) === false) continue;
    const sections = app.sections
      .filter((section) => section.when !== 'books' || books !== 'NOT_SET_UP')
      .map((section) => ({
        ...section,
        links: section.links.flatMap((link): ResolvedLink[] => {
          const state = linkState(link, user, config);
          return state === 'hide' ? [] : [{ ...link, app: app.id, sectionId: section.id, locked: state === 'locked' }];
        }),
      }))
      .filter((section) => section.links.length > 0);
    // An overview page alone does not make the app usable.
    const realLinks = sections.some((section) => section.links.some((link) => !link.overview));
    if (!realLinks) continue;
    out.push({ ...app, sections, homePath: homeOf(sections) });
  }
  return out;
}

/**
 * Tenant extension screens (#196) from `/me/config.sidebar`, added as an "Extensions"
 * section of the app their sidebar section belongs to (accounting → Accounting, any
 * other section → Inventory). The server has already filtered them by permission.
 */
export function withExtensions(apps: ResolvedApp[], config?: MeConfig | null): ResolvedApp[] {
  if (!config) return apps;
  const byApp = new Map<AppId, ResolvedLink[]>();
  for (const section of config.sidebar ?? []) {
    const app: AppId = section.id === 'accounting' ? 'accounting' : 'inventory';
    for (const child of section.children) {
      if (!String(child.key).startsWith('ext:')) continue;
      const list = byApp.get(app) ?? [];
      list.push({ id: String(child.key), label: child.label, hint: 'A screen your company added', path: child.path, app, sectionId: 'extensions', locked: Boolean(child.locked) });
      byApp.set(app, list);
    }
  }
  if (!byApp.size) return apps;
  return apps.map((app) => {
    const links = byApp.get(app.id);
    return links ? { ...app, sections: [...app.sections, { id: 'extensions', title: 'Extensions', icon: 'settings' as const, links }] } : app;
  });
}

/** The link a URL is on within one app: the longest matching path prefix among its links. */
export function activeLinkIn(app: ResolvedApp | null, pathname: string): ResolvedLink | null {
  if (!app) return null;
  let best: ResolvedLink | null = null;
  let bestLength = -1;
  for (const link of app.sections.flatMap((s) => s.links)) {
    for (const prefix of [link.path, ...(link.matches ?? [])]) {
      if (startsAt(pathname, prefix) && prefix.length > bestLength) {
        best = link;
        bestLength = prefix.length;
      }
    }
  }
  return best;
}

const startsAt = (pathname: string, prefix: string) => pathname === prefix || pathname.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`);

/** Every (prefix, app, link) the manifest knows, longest prefix first. */
const PREFIXES = APP_MANIFEST.flatMap((app) =>
  app.sections.flatMap((section) => section.links.flatMap((link) => [link.path, ...(link.matches ?? [])].map((prefix) => ({ prefix, app: app.id, link })))),
).sort((a, b) => b.prefix.length - a.prefix.length);

/**
 * The app and page a URL belongs to, by the longest matching path prefix. A shared
 * page (customers, approvals…) reports the apps it can sit in instead of one app.
 */
export function appForPath(pathname: string): { app: AppId | null; link: AppLink | null; shared: AppId[] | 'all' | null } {
  const sharedKey = Object.keys(SHARED_PATHS)
    .sort((a, b) => b.length - a.length)
    .find((prefix) => startsAt(pathname, prefix));
  const match = PREFIXES.find((p) => startsAt(pathname, p.prefix));
  if (sharedKey) return { app: null, link: match?.link ?? null, shared: SHARED_PATHS[sharedKey] };
  return { app: match?.app ?? null, link: match?.link ?? null, shared: null };
}

/** The app a user lands in when nothing else says: Accounting for accountants, Inventory otherwise (never Admin). */
export function homeAppFor(role: string | null | undefined): AppId {
  return (role ?? '').toUpperCase() === 'ACCOUNTANT' ? 'accounting' : 'inventory';
}

/**
 * Which app's sidebar a page shows (plan decision D5), in order:
 * 1. the page's own app, when it belongs to one;
 * 2. for a shared page, a `?app=` parameter on the link (notification, email and search links add it);
 * 3. the app last shown in this browser tab (kept in sessionStorage, so it survives a refresh);
 * 4. the user's home app (Accounting for accountants, Inventory otherwise);
 * and any app the user cannot open is skipped, falling back to the first one they can.
 */
export function resolveActiveApp(input: {
  pathname: string;
  search?: string;
  lastApp?: string | null;
  role?: string | null;
  visible: AppId[];
}): AppId | null {
  const { app, shared } = appForPath(input.pathname);
  const can = (id: string | null | undefined): id is AppId => Boolean(id) && input.visible.includes(id as AppId);
  if (!shared) {
    if (can(app)) return app;
    return can(homeAppFor(input.role)) ? homeAppFor(input.role) : (input.visible[0] ?? null);
  }
  const allowedHere = (id: string | null | undefined): id is AppId => can(id) && (shared === 'all' || shared.includes(id as AppId));
  const fromLink = new URLSearchParams(input.search ?? '').get('app');
  if (allowedHere(fromLink)) return fromLink;
  if (allowedHere(input.lastApp)) return input.lastApp;
  const home = homeAppFor(input.role);
  if (allowedHere(home)) return home;
  return input.visible.find((id) => allowedHere(id)) ?? input.visible[0] ?? null;
}
