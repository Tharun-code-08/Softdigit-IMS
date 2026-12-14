import { useEffect, useRef, useState } from 'react';
import { uploadAssetUrl } from '@/lib/upload-url';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ChevronUp, Settings, HelpCircle, Menu, MoveDiagonal } from '@/components/ui/icons';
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
import { useSidebarApp } from '@/lib/apps/sidebar-app';
import { AppSidebarNav } from '@/components/navigation/AppSidebarNav';
import { SidebarResizeHandle } from '@/components/navigation/SidebarResizeHandle';
import { SIDEBAR_DEFAULT_WIDTH, SIDEBAR_MINI_WIDTH } from '@/lib/sidebar-size';

/** Entries left out of the mini sidebar. */
const MINI_HIDDEN = new Set(['people', 'more']);

type SidebarProps = {
  /** Desktop: true shows the mini sidebar (icon with a short name under it), false the full one. */
  collapsed: boolean; onCollapsedChange: (collapsed: boolean) => void;
  /** Desktop: width of the full sidebar in pixels; `done` is true when a drag or key press ends. */
  width?: number; onWidthChange?: (width: number, done: boolean) => void;
  isMobile?: boolean; mobileOpen?: boolean; onMobileOpenChange?: (open: boolean) => void;
};

/**
 * The fixed, simple sidebar: Home, Products, Stock, Buying, Selling, People and More
 * tools (Reports is its own app, opened from the launcher), then Help, Settings and the account menu. Entries the user may not
 * open are left out. Every other page is one click away under More tools or the
 * header launcher.
 *
 * On desktop the two-headed arrow at the top switches between the full sidebar (icon and
 * name side by side) and the mini one (icon with its name in small type under it), and the
 * right edge drags to any width. It never hides. Phones get the full sidebar as a slide-in
 * drawer, closed from its menu button.
 */
export function Sidebar({ collapsed, onCollapsedChange, width = SIDEBAR_DEFAULT_WIDTH, onWidthChange, isMobile = false, mobileOpen = false, onMobileOpenChange }: SidebarProps) {
  const nav = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const user = useAuthStore(s => s.user);
  const clear = useAuthStore(s => s.clear);
  const meConfig = useMeConfig();
  const [profileOpen, setProfileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);
  const mini = collapsed && !isMobile;
  const hidden = isMobile && !mobileOpen;
  // The mini sidebar keeps the everyday entries; People and More tools show when it is opened.
  const items = sidebarItems(user, meConfig).filter(item => !mini || !MINI_HIDDEN.has(item.id));
  const activeItem = activeSidebarItem(location.pathname, location.search);
  // Accounting, Compliance, Reports and Admin pages show their own app's sidebar instead of the Inventory one.
  const sidebarApp = useSidebarApp();
  const otherApp = sidebarApp && sidebarApp.id !== 'inventory' ? sidebarApp : null;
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
    <aside
      inert={hidden ? true : undefined}
      aria-hidden={hidden}
      data-sidebar-mode={isMobile ? 'drawer' : mini ? 'mini' : 'full'}
      className={cn('sidebar simple-sidebar no-print fixed inset-y-0 left-0 z-50 flex flex-col border-r border-border bg-card transition-[width,transform] duration-200 ease-out',
        mini && 'is-mini',
        isMobile && ['w-[280px] max-w-[85vw] md:hidden', mobileOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full'])}
      style={isMobile ? undefined : { width: mini ? SIDEBAR_MINI_WIDTH : width }}>
      <div className="simple-sidebar-brand">
        {isMobile ? <button
          type="button"
          className="simple-menu-button"
          onClick={() => onMobileOpenChange?.(false)}
          aria-label="Close navigation"
          aria-expanded={mobileOpen}
          title="Close navigation"
          data-testid="sidebar-menu-button"
        >
          <Menu size={20} aria-hidden="true" />
        </button> : null}
        {!mini && <><BrandLogo size={28} iconOnly /><span className="min-w-0 flex-1 truncate text-sm font-semibold">SoftdigitIMS</span></>}
        {!isMobile && <button
          type="button"
          className="simple-menu-button simple-sidebar-toggle"
          onClick={() => onCollapsedChange(!collapsed)}
          aria-label={mini ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-expanded={!mini}
          title={mini ? 'Expand sidebar' : 'Collapse sidebar'}
          data-testid="sidebar-menu-button"
        >
          <MoveDiagonal size={19} aria-hidden="true" />
        </button>}
      </div>
      {otherApp ? <AppSidebarNav app={otherApp} mini={mini} onLinkClick={linkClick} /> : <nav className="simple-main-nav" aria-label="Main navigation">
        {items.map(item => {
          const active = item.id === activeItem;
          const Icon = item.icon;
          return <Link key={item.id} to={item.path} onClick={linkClick(item.path)}
            onMouseEnter={() => preloadRoute(item.path.split('?')[0])} onFocus={() => preloadRoute(item.path.split('?')[0])}
            className={cn('simple-nav-link', active && 'active', mini && 'mini')} data-nav-id={item.id}
            aria-current={active ? 'page' : undefined} title={mini ? item.label : undefined}>
            <Icon size={mini ? 22 : 20} aria-hidden="true" />
            {mini ? <span className="simple-mini-label">{item.label}</span> : <span><strong>{item.label}</strong></span>}
          </Link>;
        })}
      </nav>}
      <div className="simple-sidebar-footer">
        <Link to="/help" className={cn('simple-footer-link', onHelp && 'active', mini && 'mini')} onClick={linkClick('/help')} title={mini ? 'Help' : undefined} aria-current={onHelp ? 'page' : undefined}><HelpCircle size={18} aria-hidden="true" /><span className={mini ? 'simple-mini-label' : undefined}>Help</span></Link>
        <Link to="/settings" className={cn('simple-footer-link', onSettings && 'active', mini && 'mini')} onClick={linkClick('/settings')} title={mini ? 'Settings' : undefined} aria-current={onSettings ? 'page' : undefined}><Settings size={18} aria-hidden="true" /><span className={mini ? 'simple-mini-label' : undefined}>Settings</span></Link>
      </div>
      <div className="simple-sidebar-account relative" ref={profileRef}>
        <button type="button" className={cn('simple-account-button', mini && 'justify-center')} aria-label="Open account menu" aria-expanded={profileOpen} disabled={signingOut} title={mini ? user?.name ?? 'My account' : undefined} onClick={() => setProfileOpen(open => !open)}>
          {user?.avatarUrl ? <img className="h-8 w-8 rounded-full object-cover" src={uploadAssetUrl(user.avatarUrl) ?? undefined} alt="" /> : <span className="simple-initials">{initials}</span>}
          {!mini && <><span className="min-w-0 flex-1 truncate text-left text-sm">{signingOut ? 'Signing out…' : user?.name ?? 'My account'}</span><ChevronUp size={15} aria-hidden="true" /></>}
        </button>
        {profileOpen && <div className="absolute bottom-full left-2 z-50 mb-2 w-64 max-w-[85vw] rounded-xl border border-border bg-popover py-1 shadow-lg"><ProfileMenuLinks variant="sidebar" onNavigate={open} onLogout={logout} onClose={() => { setProfileOpen(false); onMobileOpenChange?.(false); }} /></div>}
      </div>
      {!isMobile && onWidthChange && <SidebarResizeHandle mini={mini} width={width} onCollapsedChange={onCollapsedChange} onWidthChange={onWidthChange} />}
    </aside>
  </>;
}
