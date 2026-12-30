/**
 * Module toggles grouped by the app each module belongs to (apps plan S8), in the
 * order the web launcher shows the apps. A module from an older API without an app
 * falls under "Across apps", so nothing is ever hidden (the accounting module used
 * to be: it had a sidebar section the old grouping did not list).
 */
export const APP_GROUPS: [string, string][] = [
  ['inventory', 'Inventory'],
  ['crm', 'CRM'],
  ['accounting', 'Accounting'],
  ['compliance', 'Compliance'],
  ['hr', 'HR'],
  ['admin', 'Admin'],
  ['shared', 'Across apps'],
];

export function groupByApp<T extends { app?: string }>(modules: T[]): { id: string; title: string; modules: T[] }[] {
  const known = new Set(APP_GROUPS.map(([id]) => id));
  return APP_GROUPS.map(([id, title]) => ({
    id,
    title,
    modules: modules.filter((m) => (m.app && known.has(m.app) ? m.app : 'shared') === id),
  })).filter((g) => g.modules.length > 0);
}
