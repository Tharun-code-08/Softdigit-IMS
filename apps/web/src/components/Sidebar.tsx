import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown, ChevronsLeft, ChevronsRight, ChevronUp, Settings, HelpCircle, Lock } from '@/components/ui/icons';
import { menuIcons } from '@/config/iconMap';
import { useLauncherStore } from '@/lib/apps/launcher-store';
import { appSidebarEntries, useSidebarApp } from '@/lib/apps/sidebar-app';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { resetClientSessionState } from '@/lib/reset-session-state';
import { cn } from '@/lib/cn';
import { useAuthStore } from '@/store/authStore';
import { ProfileMenuLinks } from '@/components/ProfileMenuLinks';
import { BrandLogo } from '@/components/BrandLogo';
import { preloadRoute } from '@/lib/route-preload';
import { trackNavOpen } from '@/lib/nav-analytics';
import { useMeConfig } from '@/hooks/use-me-config';
import { activeSidebarItem, sidebarItems } from '@/lib/simple-navigation';

type SidebarProps = {
  collapsed: boolean; onCollapsedChange: (collapsed: boolean) => void;
  isMobile?: boolean; mobileOpen?: boolean; onMobileOpenChange?: (open: boolean) => void;
};

/**
 * The sidebar of the app the user is working in (picked in the launcher):
 * - Inventory: the fixed, simple sidebar (Home, Products, Stock, Buying, Selling,
 *   People, Reports and More tools). Entries the user may not open are left out.
 * - Accounting, Compliance and Admin: the app's own sections; a section's pages show
 *   as tabs in the header row.
 * Then Help, Settings and the account menu. The row under the logo names the app and
 * opens the launcher to switch.
 */
export function Sidebar({ collapsed, onCollapsedChange, isMobile = false, mobileOpen = false, onMobileOpenChange }: SidebarProps) {
  const nav = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const user = useAuthStore(s => s.user);
  const clear = useAuthStore(s => s.clear);
  const meConfig = useMeConfig();
  const [profileOpen, setProfileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);
  const expanded = !collapsed || isMobile;
  const items = sidebarItems(user, meConfig);
  const activeItem = activeSidebarItem(location.pathname, location.search);
  const { app: sidebarApp, apps } = useSidebarApp();
  const openLauncher = useLauncherStore(s => s.setOpen);
  // Accounting, Compliance and Admin list their own sections; Inventory keeps the simple sidebar.
  const appEntries = sidebarApp && sidebarApp.id !== 'inventory' ? appSidebarEntries(sidebarApp, location.pathname) : null;
  const AppIcon = sidebarApp ? menuIcons[sidebarApp.icon] : null;
  const initials = (user?.name ?? 'User').split(' ').map(part => part[0]).slice(0, 2).join('').toUpperCase();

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

  const onHelp = location.pathname === '/help';
  const onSettings = location.pathname === '/settings';

  return <>
    {isMobile && mobileOpen && <button type="button" className="fixed inset-0 z-40 bg-slate-900/30 md:hidden" aria-label="Close navigation" onClick={() => onMobileOpenChange?.(false)} />}
    <aside inert={isMobile && !mobileOpen ? true : undefined} aria-hidden={isMobile && !mobileOpen} className={cn('sidebar simple-sidebar no-print fixed inset-y-0 left-0 z-50 flex flex-col border-r border-border bg-card transition-[width,transform] duration-200',
      isMobile ? ['w-[280px] max-w-[85vw] md:hidden', mobileOpen ? 'translate-x-0' : '-translate-x-full'] : collapsed ? 'w-[72px]' : 'w-[240px]')}>
      <div className="simple-sidebar-brand">
        {expanded ? (
          <BrandLogo size={30} iconOnly />
        ) : (
          // Collapsed: the logo is the way back. Hover or focus flips it over to show », and a click expands.
          <button
            type="button"
            onClick={() => onCollapsedChange(false)}
            aria-label="Expand sidebar"
            title="Expand sidebar"
            className="group/expand relative h-[34px] w-[34px] shrink-0 rounded-lg [perspective:600px] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary"
            data-testid="sidebar-expand"
          >
            <span className="absolute inset-0 transition-transform duration-500 ease-out [transform-style:preserve-3d] group-hover/expand:[transform:rotateY(180deg)] group-focus-visible/expand:[transform:rotateY(180deg)]">
              <span className="absolute inset-0 flex items-center justify-center [backface-visibility:hidden]">
                <BrandLogo size={30} iconOnly />
              </span>
              <span className="absolute inset-0 flex items-center justify-center rounded-lg bg-accent text-primary [backface-visibility:hidden] [transform:rotateY(180deg)]">
                <ChevronsRight size={18} aria-hidden="true" />
              </span>
            </span>
          </button>
        )}
        {expanded && <span className="text-sm font-semibold">SoftdigitIMS</span>}
        {expanded && <button type="button" className="ml-auto rounded p-1 text-muted-foreground hover:bg-accent" onClick={() => isMobile ? onMobileOpenChange?.(false) : onCollapsedChange(true)} aria-label={isMobile ? 'Close navigation' : 'Collapse sidebar'}><ChevronsLeft size={16} aria-hidden="true" /></button>}
      </div>
      {expanded && sidebarApp && AppIcon && apps.length > 1 && (
        <button type="button" onClick={() => openLauncher(true)} className="mx-3 mb-1 flex items-center gap-2 rounded-lg border border-border px-2.5 py-1.5 text-left text-xs text-muted-foreground hover:bg-accent hover:text-foreground" aria-label={`${sidebarApp.title}: switch app`} data-testid="sidebar-app-switch">
          <AppIcon size={15} aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate font-semibold text-foreground">{sidebarApp.title}</span>
          <ChevronDown size={13} aria-hidden="true" />
        </button>
      )}
      <nav className="simple-main-nav" aria-label={sidebarApp && appEntries ? `${sidebarApp.title} navigation` : 'Main navigation'}>
        {appEntries ? appEntries.map(entry => {
          const Icon = menuIcons[entry.icon];
          return <Link key={entry.id} to={entry.path} onClick={linkClick(entry.path)}
            onMouseEnter={() => preloadRoute(entry.path.split('?')[0])} onFocus={() => preloadRoute(entry.path.split('?')[0])}
            className={cn('simple-nav-link', entry.active && 'active', !expanded && 'icon-only')} data-nav-id={entry.id}
            aria-label={expanded ? undefined : entry.label} aria-current={entry.active ? 'page' : undefined} title={expanded ? (entry.locked ? 'Not in your plan' : undefined) : entry.label}>
            <Icon size={20} aria-hidden="true" />
            {expanded && <span><strong>{entry.label}</strong></span>}
            {expanded && entry.locked && <Lock size={12} className="ml-auto opacity-60" aria-label="Not in your plan" />}
          </Link>;
        }) : items.map(item => {
          const active = item.id === activeItem;
          const Icon = item.icon;
          return <Link key={item.id} to={item.path} onClick={linkClick(item.path)}
            onMouseEnter={() => preloadRoute(item.path.split('?')[0])} onFocus={() => preloadRoute(item.path.split('?')[0])}
            className={cn('simple-nav-link', active && 'active', !expanded && 'icon-only')} data-nav-id={item.id}
            aria-label={expanded ? undefined : item.label} aria-current={active ? 'page' : undefined} title={expanded ? undefined : item.label}>
            <Icon size={20} aria-hidden="true" />
            {expanded && <span><strong>{item.label}</strong></span>}
          </Link>;
        })}
      </nav>
      <div className="simple-sidebar-footer">
        <Link to="/help" className={cn('simple-footer-link', onHelp && 'active')} onClick={linkClick('/help')} title="Help" aria-label={expanded ? undefined : 'Help'} aria-current={onHelp ? 'page' : undefined}><HelpCircle size={18} aria-hidden="true" />{expanded && <span>Help</span>}</Link>
        <Link to="/settings" className={cn('simple-footer-link', onSettings && 'active')} onClick={linkClick('/settings')} title="Settings" aria-label={expanded ? undefined : 'Settings'} aria-current={onSettings ? 'page' : undefined}><Settings size={18} aria-hidden="true" />{expanded && <span>Settings</span>}</Link>
      </div>
      <div className="simple-sidebar-account relative" ref={profileRef}>
        <button type="button" className="simple-account-button" aria-label="Open account menu" aria-expanded={profileOpen} disabled={signingOut} onClick={() => setProfileOpen(open => !open)}>
          {user?.avatarUrl ? <img className="h-8 w-8 rounded-full object-cover" src={user.avatarUrl} alt="" /> : <span className="simple-initials">{initials}</span>}
          {expanded && <><span className="min-w-0 flex-1 truncate text-left text-sm">{signingOut ? 'Signing out…' : user?.name ?? 'My account'}</span><ChevronUp size={15} aria-hidden="true" /></>}
        </button>
        {profileOpen && <div className="absolute bottom-full left-2 z-50 mb-2 w-64 max-w-[85vw] rounded-xl border border-border bg-popover py-1 shadow-lg"><ProfileMenuLinks variant="sidebar" onNavigate={open} onLogout={logout} onClose={() => { setProfileOpen(false); onMobileOpenChange?.(false); }} /></div>}
      </div>
    </aside>
  </>;
}
