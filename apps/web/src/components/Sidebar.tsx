import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ChevronsLeft, ChevronUp, ChevronDown, Settings, HelpCircle, Lock } from '@/components/ui/icons';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { resetClientSessionState } from '@/lib/reset-session-state';
import { cn } from '@/lib/cn';
import { useAuthStore } from '@/store/authStore';
import { ProfileMenuLinks } from '@/components/ProfileMenuLinks';
import { BrandLogo } from '@/components/BrandLogo';
import { menuIcons } from '@/config/iconMap';
import { preloadRoute } from '@/lib/route-preload';
import { trackNavOpen } from '@/lib/nav-analytics';
import { activeLinkIn } from '@/lib/apps/resolve';
import { useActiveApp } from '@/lib/apps/use-active-app';
import { useLauncherStore } from '@/lib/apps/launcher-store';

type SidebarProps = {
  collapsed: boolean; onCollapsedChange: (collapsed: boolean) => void;
  isMobile?: boolean; mobileOpen?: boolean; onMobileOpenChange?: (open: boolean) => void;
};

/**
 * The sidebar of the app the page belongs to (apps plan S3): an app switcher at the
 * top (it opens the launcher), then the app's sections with their pages. Collapsed,
 * it shows one icon per section, which opens the section's first page.
 */
export function Sidebar({ collapsed, onCollapsedChange, isMobile = false, mobileOpen = false, onMobileOpenChange }: SidebarProps) {
  const nav = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const user = useAuthStore(s => s.user);
  const clear = useAuthStore(s => s.clear);
  const openLauncher = useLauncherStore(s => s.setOpen);
  const [profileOpen, setProfileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);
  const expanded = !collapsed || isMobile;
  const { app } = useActiveApp();
  const activeLink = activeLinkIn(app, location.pathname);
  const initials = (user?.name ?? 'User').split(' ').map(part => part[0]).slice(0, 2).join('').toUpperCase();
  const AppIcon = app ? menuIcons[app.icon] : null;

  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(event.target as Node)) setProfileOpen(false);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setProfileOpen(false); onMobileOpenChange?.(false); } };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', escape); };
  }, [onMobileOpenChange]);

  function open(path: string) {
    trackNavOpen(path);
    setProfileOpen(false);
    nav(path);
    onMobileOpenChange?.(false);
  }

  /** Navigation entries are real links (new tab, copy link); a plain click still closes menus. */
  function linkClick(path: string) {
    return (event: React.MouseEvent<HTMLAnchorElement>) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      trackNavOpen(path);
      setProfileOpen(false);
      onMobileOpenChange?.(false);
    };
  }

  async function logout() {
    if (signingOut) return;
    setSigningOut(true);
    try { await api.post('/auth/logout'); } catch { /* session still clears locally */ }
    delete api.defaults.headers.common.Authorization;
    resetClientSessionState(queryClient);
    clear();
    open('/login');
  }

  return <>
    {isMobile && mobileOpen && <button type="button" className="fixed inset-0 z-40 bg-slate-900/30 md:hidden" aria-label="Close navigation" onClick={() => onMobileOpenChange?.(false)} />}
    <aside inert={isMobile && !mobileOpen ? true : undefined} aria-hidden={isMobile && !mobileOpen} className={cn('sidebar simple-sidebar no-print fixed inset-y-0 left-0 z-50 flex flex-col border-r border-border bg-card transition-[width,transform] duration-200',
      isMobile ? ['w-[280px] max-w-[85vw] md:hidden', mobileOpen ? 'translate-x-0' : '-translate-x-full'] : collapsed ? 'w-[72px]' : 'w-[240px]')}>
      <div className="simple-sidebar-brand">
        <BrandLogo size={30} iconOnly />
        {expanded && <span className="text-sm font-semibold">SoftdigitIMS</span>}
        {expanded && <button type="button" className="ml-auto rounded p-1 text-muted-foreground hover:bg-accent" onClick={() => isMobile ? onMobileOpenChange?.(false) : onCollapsedChange(true)} aria-label={isMobile ? 'Close navigation' : 'Collapse sidebar'}><ChevronsLeft size={16} aria-hidden="true" /></button>}
      </div>
      {app && AppIcon && (
        <button type="button" className={cn('app-switcher', !expanded && 'icon-only')} onClick={() => { onMobileOpenChange?.(false); openLauncher(true); }}
          aria-label={`${app.title}: switch app`} title={expanded ? undefined : `${app.title}: switch app`} data-testid="app-switcher">
          <span className="app-switcher-icon"><AppIcon size={18} /></span>
          {expanded && <><span className="min-w-0 flex-1 truncate text-left"><strong>{app.title}</strong><small>Switch app</small></span><ChevronDown size={15} /></>}
        </button>
      )}
      <nav className="simple-main-nav app-nav" aria-label="Main navigation">
        {app?.sections.map(section => {
          const SectionIcon = menuIcons[section.icon];
          const sectionActive = section.links.some(link => link.id === activeLink?.id);
          if (!expanded) {
            const first = section.links.find(link => !link.locked) ?? section.links[0];
            return <Link key={section.id} to={first.path} onClick={linkClick(first.path)} onMouseEnter={() => preloadRoute(first.path)} onFocus={() => preloadRoute(first.path)}
              className={cn('simple-nav-link icon-only', sectionActive && 'active')} aria-label={section.title} title={section.title} aria-current={sectionActive ? 'true' : undefined}>
              <SectionIcon size={20} aria-hidden="true" />
            </Link>;
          }
          return <div key={section.id} className="app-nav-section" role="group" aria-label={section.title}>
            <p className="app-nav-heading"><SectionIcon size={15} aria-hidden="true" />{section.title}</p>
            {section.links.map(link => {
              const active = link.id === activeLink?.id;
              return <Link key={link.id} to={link.path} onClick={linkClick(link.path)} onMouseEnter={() => preloadRoute(link.path)} onFocus={() => preloadRoute(link.path)}
                className={cn('app-nav-link', active && 'active', link.locked && 'locked')} aria-current={active ? 'page' : undefined}
                title={link.locked ? 'Not in your plan' : link.hint}>
                <span className="min-w-0 line-clamp-2 text-left">{link.label}</span>
                {link.locked && <Lock size={12} aria-label="Not in your plan" />}
              </Link>;
            })}
          </div>;
        })}
      </nav>
      <div className="simple-sidebar-footer">
        <Link to="/help" className={cn('simple-footer-link', location.pathname === '/help' && !activeLink && 'active')} onClick={linkClick('/help')} title="Help" aria-label={expanded ? undefined : 'Help'} aria-current={location.pathname === '/help' && !activeLink ? 'page' : undefined}><HelpCircle size={18} aria-hidden="true" />{expanded && <span>Help</span>}</Link>
        <Link to="/settings" className={cn('simple-footer-link', location.pathname === '/settings' && !activeLink && 'active')} onClick={linkClick('/settings')} title="Settings" aria-label={expanded ? undefined : 'Settings'} aria-current={location.pathname === '/settings' && !activeLink ? 'page' : undefined}><Settings size={18} aria-hidden="true" />{expanded && <span>Settings</span>}</Link>
      </div>
      <div className="simple-sidebar-account relative" ref={profileRef}>
        <button type="button" className="simple-account-button" aria-label="Open account menu" aria-expanded={profileOpen} disabled={signingOut} onClick={() => setProfileOpen(open => !open)}>
          {user?.avatarUrl ? <img className="h-8 w-8 rounded-full object-cover" src={user.avatarUrl} alt="" /> : <span className="simple-initials">{initials}</span>}
          {expanded && <><span className="min-w-0 flex-1 truncate text-left text-sm">{signingOut ? 'Signing out…' : user?.name ?? 'My account'}</span><ChevronUp size={15} /></>}
        </button>
        {profileOpen && <div className="absolute bottom-full left-2 z-50 mb-2 w-64 max-w-[85vw] rounded-xl border border-border bg-popover py-1 shadow-lg"><ProfileMenuLinks variant="sidebar" onNavigate={open} onLogout={logout} /></div>}
      </div>
    </aside>
  </>;
}
