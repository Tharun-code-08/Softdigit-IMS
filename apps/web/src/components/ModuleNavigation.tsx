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
  if (!section || section.links.length < 2) return null;
  return <nav className="erp-module-nav" aria-label={`${section.title} navigation`}>
    <span className="erp-module-section">{section.title}</span>
    <span className="erp-module-divider" />
    {section.links.map(item => <NavLink key={item.id} to={item.path} className={() => item.id === link?.id ? 'module-active' : ''}>{item.label}</NavLink>)}
  </nav>;
}
