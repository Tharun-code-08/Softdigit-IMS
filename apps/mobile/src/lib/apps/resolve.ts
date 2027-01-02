import { PHONE_APPS, type PhoneApp, type PhoneAppId, type PhoneLink } from './manifest';
import { isSwitchedOff } from '@/lib/phone-switches';
import { isGuestHouse } from '@/lib/pos/till';
import { serverCan } from '@/lib/server-can';

/** What the resolver needs from `/me/config` (absent until it has loaded once). */
export type AppsConfig = {
  /** `blockedBy`: why one is not usable. 'config' and 'plan' close it for everybody, 'role' and 'permission' only for this person. */
  modules?: Record<string, { usable: boolean; blockedBy?: string | null } | undefined>;
  apps?: Array<{ id: string; usable: boolean }>;
  businessTemplate?: string | null;
  serverCan?: string[];
} | null | undefined;

export type LinkContext = {
  config: AppsConfig;
  can: (permission: string) => boolean;
  /** The sections switched off for this phone. */
  phoneOff?: readonly string[];
};

/**
 * Whether a link shows (mobile 2.1): its module is usable (a module the server reports as not
 * usable hides it; before the config has loaded the API still guards every page), it is not
 * switched off for phones, the server knows it, and the person holds its permission. A guest house has no till here.
 */
export function linkVisible(link: PhoneLink, ctx: LinkContext): boolean {
  if (link.id === 'pos' && isGuestHouse(ctx.config)) return false;
  if (link.phoneSwitch && isSwitchedOff(ctx.phoneOff ?? [], link.phoneSwitch)) return false;
  if (link.needs && !serverCan(ctx.config, link.needs)) return false;
  return allowed(link, ctx) || (!!link.fallback && allowed(link.fallback, ctx));
}

function allowed(need: { module?: string; permission?: string; besideRight?: true }, ctx: LinkContext): boolean {
  const mod = need.module ? ctx.config?.modules?.[need.module] : undefined;
  if (mod && !mod.usable && !(need.besideRight && isClosedToOne(mod))) return false;
  return !need.permission || ctx.can(need.permission);
}

/** A module that is on for the company, and closed only because this person lacks the right it is asked for. */
export const isClosedToOne = ({ usable, blockedBy }: { usable: boolean; blockedBy?: string | null }): boolean => !usable && (blockedBy === 'permission' || blockedBy === 'role');

/** One that the company has switched off, or that its plan leaves out. */
export const isClosedToAll = (module: { usable: boolean; blockedBy?: string | null }): boolean => !module.usable && !isClosedToOne(module);

/** Whether a page that belongs to a link opens with any one of these rights, where the module and the switch of the link allow it. */
export const mayOpen = ({ id, label, icon, route, module, phoneSwitch, besideRight, needs }: PhoneLink, rights: readonly string[], ctx: LinkContext): boolean =>
  rights.some((permission) => linkVisible({ id, label, icon, route, module, phoneSwitch, besideRight, needs, permission }, ctx));

/** Whether somebody may make what the `create` of a link names. */
export function mayCreate(link: PhoneLink, ctx: LinkContext): boolean {
  const { create } = link;
  const read = create?.reads === undefined ? undefined : ctx.config?.modules?.[create.reads];
  return create !== undefined && !(read && isClosedToAll(read)) && mayOpen(link, create.rights, ctx);
}

export type AppsPerson = {
  /** Works only for HR (lib/hr/who). */
  hrAlone?: boolean;
  /** Whether a link shows to this person (`linkVisible`). */
  visible?: (link: PhoneLink) => boolean;
};

/**
 * The phone apps this person can open, in order. The server decides (`/me/config` apps[]); before
 * the config has loaded, Inventory only (the app every earlier version opened).
 *
 * Somebody who works only for HR has HR and nothing else: the server counts an app as usable when
 * one of its modules asks for no right. HR and the CRM are offered only when this phone has a page of
 * it for them: the website has more of both than the phone. The CRM needs a server that does a step
 * once for each key, as what was done without a connection is sent until it is answered.
 */
export function usableApps(config: AppsConfig, { hrAlone = false, visible = () => true }: AppsPerson = {}): PhoneAppId[] {
  if (hrAlone) return ['hr'];
  if (!config?.apps) return ['inventory'];
  const usable = new Set(config.apps.filter((a) => a.usable).map((a) => a.id));
  const offered = (app: PhoneApp) => {
    if (app.id === 'crm' && !serverCan(config, 'crm')) return false;
    // The sections of the workspace itself are in every app.
    return (app.id !== 'hr' && app.id !== 'crm') || app.sections.some((s) => s.id !== 'workspace' && s.links.some(visible));
  };
  const apps = PHONE_APPS.filter((app) => usable.has(app.id) && offered(app)).map((app) => app.id);
  return apps.length ? apps : ['inventory'];
}

/**
 * Approved choice 1: the app last used on this phone, when the person can still open it; the first
 * time, Inventory when they can open it, else the first app they can.
 */
export function startApp(remembered: string | null | undefined, usable: PhoneAppId[]): PhoneAppId {
  if (remembered && (usable as string[]).includes(remembered)) return remembered as PhoneAppId;
  return usable.includes('inventory') ? 'inventory' : (usable[0] ?? 'inventory');
}

/** An app shell opened for someone who can't use it sends them to one they can. */
export function redirectFrom(app: PhoneAppId, usable: PhoneAppId[]): PhoneAppId | null {
  return usable.includes(app) ? null : startApp(null, usable);
}

/** The switcher shows only when there is somewhere to switch to. */
export function otherApps(current: PhoneAppId, usable: PhoneAppId[]): PhoneAppId[] {
  return usable.filter((a) => a !== current);
}
