import { PHONE_APPS, type PhoneAppId, type PhoneLink } from './manifest';
import { isSwitchedOff } from '@/lib/phone-switches';
import { isGuestHouse } from '@/lib/pos/till';

/** What the resolver needs from `/me/config` (absent until it has loaded once). */
export type AppsConfig = {
  modules?: Record<string, { usable: boolean } | undefined>;
  apps?: Array<{ id: string; usable: boolean }>;
  businessTemplate?: string | null;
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
 * switched off for phones and the person holds its permission. A guest house has no till here.
 */
export function linkVisible(link: PhoneLink, ctx: LinkContext): boolean {
  if (link.id === 'pos' && isGuestHouse(ctx.config)) return false;
  if (link.phoneSwitch && isSwitchedOff(ctx.phoneOff ?? [], link.phoneSwitch)) return false;
  return allowed(link, ctx) || (!!link.fallback && allowed(link.fallback, ctx));
}

function allowed(need: { module?: string; permission?: string }, ctx: LinkContext): boolean {
  const mod = need.module ? ctx.config?.modules?.[need.module] : undefined;
  if (mod && !mod.usable) return false;
  return !need.permission || ctx.can(need.permission);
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
 * one of its modules asks for no right. HR is offered to others only when this phone has a page of
 * it for them: the website has more of HR than the phone.
 */
export function usableApps(config: AppsConfig, { hrAlone = false, visible = () => true }: AppsPerson = {}): PhoneAppId[] {
  if (hrAlone) return ['hr'];
  if (!config?.apps) return ['inventory'];
  const usable = new Set(config.apps.filter((a) => a.usable).map((a) => a.id));
  const apps = PHONE_APPS.filter((app) => usable.has(app.id) && (app.id !== 'hr' || app.sections.some((s) => s.links.some(visible)))).map((app) => app.id);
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
