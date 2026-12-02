import { Link, useLocation } from 'react-router-dom';
import { AppLauncher } from '@/components/ui/icons';
import { cn } from '@/lib/cn';
import { sectionHome, sectionMeta } from '@/lib/apps/app-sidebar';
import { activeLinkIn } from '@/lib/apps/resolve';
import { useLauncherStore } from '@/lib/apps/launcher-store';
import type { ResolvedApp } from '@/lib/apps/types';
import { preloadRoute } from '@/lib/route-preload';

type Props = {
  app: ResolvedApp;
  mini: boolean;
  /** Click handler for links (closes menus and the phone drawer). */
  onLinkClick: (path: string) => (event: React.MouseEvent<HTMLAnchorElement>) => void;
};

/**
 * The sidebar of Accounting, Compliance and Admin, built like the Inventory one: one entry
 * per section (Home, Receivables, Payables…), each opening the section's first page. The
 * section's pages show as tabs at the top of the page, as Stock, Buying and Selling do.
 * The app's name heads the list and opens the app launcher.
 */
export function AppSidebarNav({ app, mini, onLinkClick }: Props) {
  const { pathname } = useLocation();
  const setLauncherOpen = useLauncherStore((s) => s.setOpen);
  const activeSectionId = activeLinkIn(app, pathname)?.sectionId ?? null;

  return <nav className="simple-main-nav" aria-label={`${app.title} navigation`}>
    {!mini && <button type="button" className="app-sidebar-title" onClick={() => setLauncherOpen(true)}
      title="Switch app" aria-label={`${app.title}. Switch app`} data-testid="sidebar-app-title">
      <span>{app.title}</span>
      <AppLauncher size={15} aria-hidden="true" />
    </button>}
    {app.sections.map((section) => {
      const { label, icon: Icon } = sectionMeta(app.id, section);
      const path = sectionHome(section);
      const active = section.id === activeSectionId;
      const locked = section.links.every((link) => link.locked);
      return <Link key={section.id} to={path} onClick={onLinkClick(path)}
        onMouseEnter={() => preloadRoute(path.split('?')[0])} onFocus={() => preloadRoute(path.split('?')[0])}
        className={cn('simple-nav-link', active && 'active', mini && 'mini')} data-nav-id={section.id}
        aria-current={active ? 'page' : undefined} title={mini ? label : locked ? 'Not in your plan' : undefined}>
        <Icon size={mini ? 22 : 20} aria-hidden="true" />
        {mini ? <span className="simple-mini-label">{label}</span> : <span><strong>{label}</strong></span>}
      </Link>;
    })}
  </nav>;
}
