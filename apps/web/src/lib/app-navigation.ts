import type { LucideIcon } from '@/components/ui/icons';
import { Bell, HelpCircle, LayoutDashboard, Plus } from '@/components/ui/icons';
import { menuIcons } from '@/config/iconMap';
import type { ResolvedApp } from '@/lib/apps/types';

export type NavCommand = {
  id: string;
  label: string;
  hint: string;
  path: string;
  /** "App · Section" for pages, "Actions" for quick actions, "General" for global pages. */
  section: string;
  icon: LucideIcon;
  keywords: string[];
};

const words = (...parts: (string | undefined)[]) => parts.filter(Boolean).map((p) => p!.toLowerCase());

/**
 * Search's pages and actions (apps plan S4), built from the apps this user may open,
 * so a module switched off, a plan without it or a missing permission hides its
 * commands exactly as it hides the sidebar link. Locked pages are left out. A page
 * shared by two apps (customers) appears once, under the first app.
 */
export function buildNavCommands(apps: ResolvedApp[]): NavCommand[] {
  const pages: NavCommand[] = [];
  const actions: NavCommand[] = [];
  const seen = new Set<string>();
  for (const app of apps) {
    for (const section of app.sections) {
      const icon = menuIcons[section.icon];
      for (const link of section.links) {
        if (link.locked || seen.has(link.path)) continue;
        seen.add(link.path);
        const where = `${app.title} · ${section.title}`;
        pages.push({
          id: `${app.id}:${link.id}`,
          label: link.label,
          hint: link.hint,
          path: link.path,
          section: where,
          icon,
          keywords: words(link.label, link.hint, section.title, app.title, ...(link.keywords ?? [])),
        });
        for (const action of link.actions ?? []) {
          actions.push({
            id: `${app.id}:${link.id}:${action.path}`,
            label: action.label,
            hint: where,
            path: action.path,
            section: 'Actions',
            icon: Plus,
            keywords: words(action.label, 'new', 'add', 'create', link.label, ...(link.keywords ?? [])),
          });
        }
      }
    }
  }
  const general: NavCommand[] = [
    { id: 'notifications', label: 'Notifications', hint: 'Alerts inbox', path: '/notifications', section: 'General', icon: Bell, keywords: words('Notifications', 'alerts', 'inbox') },
    { id: 'tools', label: 'More tools', hint: 'Every page, by app', path: '/tools', section: 'General', icon: LayoutDashboard, keywords: words('More tools', 'all', 'apps') },
    { id: 'help', label: 'Help & Support', hint: 'Guides and workflows', path: '/help', section: 'General', icon: HelpCircle, keywords: words('Help', 'support', 'guide', 'how to') },
  ];
  return [...pages, ...actions, ...general];
}

/** Commands whose words contain the query; all of them for an empty query. */
export function filterNavCommands(commands: NavCommand[], query: string): NavCommand[] {
  const q = query.trim().toLowerCase();
  if (!q) return commands;
  return commands.filter((cmd) => cmd.keywords.some((k) => k.includes(q)));
}
