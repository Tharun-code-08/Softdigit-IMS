import type { AppId } from '@/api/me-config';
import type { MenuIconKey } from '@/config/iconMap';

export type { AppId };

/** One page in an app's sidebar. */
export type AppLink = {
  /** Unique across the manifest; used as a React key and in tests. */
  id: string;
  label: string;
  /** One line shown under the label in the launcher, search and More tools. */
  hint: string;
  path: string;
  /**
   * The module whose `/me/config` usable flag decides whether the link shows (it is the
   * module the page's API requires). Omitted for pages that are not part of a module.
   */
  module?: string;
  /**
   * Further modules the page needs switched on, as its API routes do (TDS belongs to
   * Compliance and reads the books): the link hides when the company has one of them off
   * and locks when the plan leaves one out. The user's permissions on them do not matter.
   */
  alsoNeeds?: string[];
  /** Extra permission checked on top of the module (and alone when there is no config yet). */
  permission?: string;
  /** Any one of these permissions is enough. */
  anyPermission?: string[];
  /** Opens this page alone to somebody whose permissions do not open its module (the till, to a supervisor). */
  orPermission?: string;
  requireOrgAdmin?: boolean;
  /** Only for companies on this business template (`/me/config.businessTemplate`). */
  template?: string;
  /** Other path prefixes that belong to this page (its "new" and detail routes are covered by the prefix already). */
  matches?: string[];
  /** Extra words the search matches on. */
  keywords?: string[];
  /**
   * An app's own overview page (Compliance home): shown only when some other link of
   * the app is, so it never makes an app appear on its own.
   */
  overview?: boolean;
  /** Quick actions offered by search ("New invoice"), shown when the page is. */
  actions?: { label: string; path: string }[];
};

export type AppSection = {
  id: string;
  title: string;
  icon: MenuIconKey;
  links: AppLink[];
  /** `books`: shown only once the company's books are set up (accounting status not NOT_SET_UP). */
  when?: 'books';
};

export type AppManifest = {
  id: AppId;
  title: string;
  description: string;
  icon: MenuIconKey;
  /** Only org admins may open it. */
  requireOrgAdmin?: boolean;
  /** `false`: left out of the launcher (Admin opens from Settings instead). */
  inLauncher?: boolean;
  /** Holding any of these opens the app (mirrors APP_ACCESS in the API registry). */
  anyPermission?: string[];
  sections: AppSection[];
};

/** A link after the user's modules, plan and permissions are applied. */
export type ResolvedLink = AppLink & { app: AppId; sectionId: string; locked: boolean };
export type ResolvedSection = Omit<AppSection, 'links'> & { links: ResolvedLink[] };
export type ResolvedApp = Omit<AppManifest, 'sections'> & { sections: ResolvedSection[]; homePath: string };
