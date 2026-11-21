import { useEffect, useRef } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { activeLinkIn } from '@/lib/apps/resolve';
import { useActiveApp } from '@/lib/apps/use-active-app';

/**
 * The second header row: tabs for the pages of the section the current page is in
 * (apps plan S3), on every app's pages. Hidden on pages that belong to no section.
 */
export function ModuleNavigation() {
  const location = useLocation();
  const { app } = useActiveApp();
  const link = activeLinkIn(app, location.pathname);
  const section = app?.sections.find(s => s.links.some(l => l.id === link?.id));
  const activeRef = useRef<HTMLAnchorElement | null>(null);
  // The tab row scrolls sideways on narrow screens: keep the current page's tab in view.
  useEffect(() => {
    activeRef.current?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
  }, [location.pathname]);
  if (!section || section.links.length < 2) return null;
  return <nav className="erp-module-nav" aria-label={`${section.title} navigation`}>
    <span className="erp-module-section">{section.title}</span>
    <span className="erp-module-divider" aria-hidden="true" />
    {section.links.map(item => <NavLink key={item.id} to={item.path} ref={item.id === link?.id ? activeRef : undefined} aria-current={item.id === link?.id ? 'page' : undefined} className={() => item.id === link?.id ? 'module-active' : ''}>{item.label}</NavLink>)}
  </nav>;
}
