import { useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Lock } from '@/components/ui/icons';
import { useMeConfig } from '@/hooks/use-me-config';
import { activeLinkIn } from '@/lib/apps/resolve';
import { useSidebarApp } from '@/lib/apps/sidebar-app';
import { activeEntryIn, groupForPath, isNavGroupId, resolveGroup } from '@/lib/simple-navigation';
import { useAuthStore } from '@/store/authStore';

/**
 * The second header row.
 * - On a page of the Stock, Buying, Selling or People group: that group's pages as tabs.
 * - Home and Products show no tabs: Products holds product work only, stock work lives under Stock.
 * - Other pages (Reports, Accounting, Compliance, Admin) keep the tabs of their app section,
 *   and so does any page while the Accounting, Compliance or Admin sidebar is showing.
 */
export function ModuleNavigation() {
  const location = useLocation();
  const user = useAuthStore(s => s.user);
  const meConfig = useMeConfig();
  const { app } = useSidebarApp();
  const activeRef = useRef<HTMLAnchorElement | null>(null);
  // The tab row scrolls sideways on narrow screens: keep the current page's tab in view.
  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
  }, [location.pathname]);

  const section = new URLSearchParams(location.search).get('section');
  // Inventory's groups give the tabs while its sidebar is showing; another app's sidebar shows its own section's tabs.
  const inInventory = !app || app.id === 'inventory';
  const groupId = !inInventory ? null : location.pathname === '/tools' ? (isNavGroupId(section) ? section : null) : groupForPath(location.pathname);
  if (groupId) {
    const group = resolveGroup(groupId, user, meConfig);
    if (!group) return null;
    const onLanding = location.pathname === '/tools';
    const activeEntry = onLanding ? null : activeEntryIn(group, location.pathname);
    return <nav className="erp-module-nav" aria-label={`${group.title} navigation`}>
      {group.id === 'stock'
        ? <span className="erp-module-section">{group.title}</span>
        : <Link to={group.home} ref={onLanding ? activeRef : undefined} aria-current={onLanding ? 'page' : undefined} className={onLanding ? 'module-active' : ''}>{group.title}</Link>}
      <span className="erp-module-divider" aria-hidden="true" />
      {group.entries.map(entry => {
        const active = entry.id === activeEntry?.id;
        return <Link key={entry.id} to={entry.path} title={entry.locked ? 'Not in your plan' : entry.hint}
          ref={active ? activeRef : undefined} aria-current={active ? 'page' : undefined}
          className={active ? 'module-active' : ''}>
          {entry.label}{entry.locked && <Lock size={11} className="ml-1" aria-label="Not in your plan" />}
        </Link>;
      })}
    </nav>;
  }

  if (!app || location.pathname === '/tools') return null;
  const link = activeLinkIn(app, location.pathname);
  const appSection = app.sections.find(s => s.links.some(l => l.id === link?.id));
  // Inventory pages outside the groups (Home, Products) have no tabs; its Reports section keeps them.
  if (!appSection || (app.id === 'inventory' && appSection.id !== 'reports') || appSection.links.length < 2) return null;
  return <nav className="erp-module-nav" aria-label={`${appSection.title} navigation`}>
    <span className="erp-module-section">{appSection.title}</span>
    <span className="erp-module-divider" aria-hidden="true" />
    {appSection.links.map(item => <Link key={item.id} to={item.path} ref={item.id === link?.id ? activeRef : undefined} aria-current={item.id === link?.id ? 'page' : undefined} className={item.id === link?.id ? 'module-active' : ''}>{item.label}</Link>)}
  </nav>;
}
