import type { CustomField } from '@/lib/custom-fields';
import { api } from '@/api/client';

/** One sidebar entry from `GET /me/config`; already filtered by plan, permission and config. */
export type MeSidebarLink = {
  key: string;
  label: string;
  path: string;
  /** Key in `menuIcons`. */
  icon: string;
  /** Plan does not include it; shown and gated on the page, as before. */
  locked: boolean;
};

export type MeSidebarSection = { id: string; title: string; children: MeSidebarLink[] };

type NamedFilters = { name: string; filters: Record<string, string | number | boolean | null> };

export type MeUserPreferences = {
  columnOrder?: string[];
  hiddenColumns?: string[];
  defaultSort?: { field: string; direction: 'asc' | 'desc' };
  defaultFilters?: Record<string, unknown>;
  pinned?: string[];
  order?: string[];
  /** Filters of a list, kept under a name (scope `crm`: the lead list). */
  savedViews?: NamedFilters[];
  /** The same for the other lists of the app. */
  moreViews?: Partial<Record<'deals' | 'people' | 'organisations', NamedFilters[]>>;
  /** Scope `ui`: the first-run tour has been shown to this person. */
  walkthroughSeen?: boolean;
};

export type ModuleBlock = 'config' | 'plan' | 'role' | 'permission';

/** The launcher's apps (apps/api/src/common/config/module-registry.ts APPS). */
export type AppId = 'inventory' | 'crm' | 'accounting' | 'compliance' | 'hr' | 'reports' | 'admin';
export type ModuleApp = AppId | 'shared';

export type MeConfig = {
  version: number;
  modules: Record<
    string,
    {
      usable: boolean;
      /** Why it is not usable; only `plan` warrants an upgrade prompt. Absent from older APIs. */
      blockedBy?: ModuleBlock | null;
      /** The lowest plan that includes a module blocked by the plan. Absent otherwise, and from older APIs. */
      requiredPlan?: 'PRO' | 'PLUS';
      label: string;
      /** The app its pages belong to, and other apps that show some of them. Absent from older APIs. */
      app?: ModuleApp;
      alsoInApps?: AppId[];
      config: { mandatoryFields: string[]; hiddenFields: string[]; label?: string; customFields?: CustomField[] };
    }
  >;
  /** Apps in launcher order; `usable` when this user can open one of its modules. Absent from older APIs. */
  apps?: { id: AppId; title: string; usable: boolean }[];
  sidebar: MeSidebarSection[];
  preferences: Record<string, MeUserPreferences>;
  /** The company's business template ("guest-house"), or null. Absent from older APIs. */
  businessTemplate?: string | null;
  regional?: { locale: string; timeZone: string; currency: string; dateStyle: Intl.DateTimeFormatOptions['dateStyle']; numberStyle: string };
};

export type CachedMeConfig = { userId: string; etag: string | null; data: MeConfig };

function isMeConfig(value: unknown): value is MeConfig {
  const v = value as Partial<MeConfig> | null;
  return !!v && typeof v === 'object' && Array.isArray(v.sidebar) && typeof v.modules === 'object' && v.modules !== null;
}

/**
 * Loads `/me/config`, revalidating with the ETag of `previous` when it belongs to
 * the same user. A `304` keeps `previous`; anything unusable throws so the caller
 * falls back to the built-in sidebar.
 */
export async function fetchMeConfig(userId: string, previous: CachedMeConfig | null): Promise<CachedMeConfig> {
  const cached = previous?.userId === userId ? previous : null;
  const res = await api.get('/me/config', {
    headers: cached?.etag ? { 'If-None-Match': cached.etag } : undefined,
    validateStatus: (status) => status === 200 || status === 304,
  });
  if (res.status === 304 && cached) return cached;
  const body = res.data as { data?: unknown } | undefined;
  const data = body && typeof body === 'object' && 'data' in body ? body.data : body;
  if (!isMeConfig(data)) throw new Error('Unexpected /me/config response');
  const etag = res.headers?.etag;
  return { userId, etag: typeof etag === 'string' ? etag : null, data };
}
