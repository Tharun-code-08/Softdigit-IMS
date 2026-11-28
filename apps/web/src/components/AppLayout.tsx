import { useCallback, useEffect, useRef, useState } from 'react';
import { clearActiveSupportSessionId, activeSupportSession } from '@/lib/support-session';
import { useNavigate, useLocation } from 'react-router-dom';
import { Bell, ChevronDown, Menu, Loader2 } from '@/components/ui/icons';
import { ProfileMenuLinks } from '@/components/ProfileMenuLinks';
import { AppShellControls } from '@/components/AppShellControls';
import { ApplicationLauncher } from '@/components/ApplicationLauncher';
import { ApprovalsInboxButton } from '@/components/ApprovalsInboxButton';
import { ModuleNavigation } from '@/components/ModuleNavigation';
import { Breadcrumbs } from '@/components/navigation/Breadcrumbs';
import { useBreadcrumbs } from '@/hooks/use-breadcrumbs';
import { CommandSpotlight } from '@/components/CommandSpotlight';
import { useWalkthroughStore } from '@/lib/walkthrough';
import { AiAssistant } from '@/components/assistant/AiAssistant';
import { FeatureWalkthrough } from '@/components/walkthrough/FeatureWalkthrough';
import { useQueryClient } from '@tanstack/react-query';
import { resetClientSessionState } from '@/lib/reset-session-state';
import { Sidebar } from './Sidebar';
import { Toaster } from '@/components/ui/sonner';
import { useAuthStore } from '@/store/authStore';
import { useMeConfigSync } from '@/hooks/use-me-config';
import { api } from '@/api/client';
import { cn } from '@/lib/cn';
import {
  useNotificationFeed,
  useUnreadNotificationCount,
  useMarkNotificationRead,
  useMarkAllNotificationsRead,
} from '@/hooks/use-notification-feed';
import { notificationVisual, timeAgo } from '@/lib/notification-presentation';
import { AppFooter } from '@/components/AppFooter';
import { OrganisationIdBadge } from '@/components/OrganisationIdBadge';
import { TrialUpgradeBanner } from '@/components/TrialUpgradeBanner';
import { AccountSecurityBanner } from '@/components/AccountSecurityBanner';
import { useSubscription } from '@/hooks/use-subscription';
import { resolvePageTitle } from '@/lib/page-titles';
import { PageTransition, RouteProgressBar } from '@/components/motion';
import { WorkspaceSwitcher } from '@/components/WorkspaceSwitcher';
import { ShopSwitcher } from '@/components/ShopSwitcher';
import { activeWorkspace } from '@/lib/workspaces';
import { roleDisplayLabel } from '@/lib/roles';
import { setExportAllowed } from '@/lib/export-gate';
import { planAllows } from '@/components/FeatureGate';

/** Below this width the sidebar starts collapsed to icons, so tablets keep room for content. */
const COMPACT_SIDEBAR_QUERY = '(max-width: 1023px)';
function prefersCompactSidebar() {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(COMPACT_SIDEBAR_QUERY).matches
    : false;
}

/** The user's last explicit expand/collapse, kept across page mounts until the breakpoint changes. */
let sidebarChoice: boolean | null = null;

/**
 * On desktop the sidebar is hidden until the pointer reaches the left edge (or the header
 * menu button is used), unless the user pins it open. The choice is kept on this device.
 */
const SIDEBAR_PINNED_KEY = 'softdigit:sidebar:pinned';
function readSidebarPinned(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_PINNED_KEY) === '1';
  } catch {
    return false;
  }
}
/** How long the sidebar waits after the pointer leaves before hiding, so a slip doesn't close it. */
const SIDEBAR_HIDE_DELAY_MS = 300;

function useIsMobile() {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false,
  );

  useEffect(() => {
    const mql = window.matchMedia('(max-width: 767px)');
    const onChange = (event: MediaQueryListEvent) => setIsMobile(event.matches);
    setIsMobile(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  return isMobile;
}

type AppLayoutProps = {
  children: React.ReactNode;
  active?: string;
};

export function AppLayout({ children, active }: AppLayoutProps) {
  const location = useLocation();
  const nav = useNavigate();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const clear = useAuthStore((s) => s.clear);
  const isMobile = useIsMobile();
  // Loads /me/config so navigation follows the company's module config.
  useMeConfigSync();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() =>
    typeof window !== 'undefined' ? sidebarChoice ?? prefersCompactSidebar() : true,
  );
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [sidebarPinned, setSidebarPinned] = useState(readSidebarPinned);
  const [sidebarPeek, setSidebarPeek] = useState(false);
  const peekTimer = useRef<number | undefined>(undefined);
  // The tour points at sidebar entries, so the sidebar stays out while it runs.
  const tourOpen = useWalkthroughStore((s) => s.open);
  const autoHideSidebar = !isMobile && !sidebarPinned;
  const sidebarShown = !autoHideSidebar || sidebarPeek || tourOpen;
  const peekSidebar = useCallback((open: boolean) => {
    window.clearTimeout(peekTimer.current);
    if (open) setSidebarPeek(true);
    else peekTimer.current = window.setTimeout(() => setSidebarPeek(false), SIDEBAR_HIDE_DELAY_MS);
  }, []);
  const setPinned = useCallback((pinned: boolean) => {
    try {
      localStorage.setItem(SIDEBAR_PINNED_KEY, pinned ? '1' : '0');
    } catch {
      // Storage blocked: the choice lasts until the page reloads.
    }
    window.clearTimeout(peekTimer.current);
    setSidebarPeek(false);
    setSidebarPinned(pinned);
    if (pinned) {
      sidebarChoice = false;
      setSidebarCollapsed(false);
    }
  }, []);

  useEffect(() => () => window.clearTimeout(peekTimer.current), []);

  // An open auto-hide sidebar closes with Escape or a click outside it.
  useEffect(() => {
    if (!autoHideSidebar || !sidebarPeek) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setSidebarPeek(false); };
    const onDown = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target?.closest('.simple-sidebar, [data-sidebar-toggle]')) setSidebarPeek(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('mousedown', onDown); };
  }, [autoHideSidebar, sidebarPeek]);
  const [spotlightOpen, setSpotlightOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [showLogoutSplash, setShowLogoutSplash] = useState(false);
  const [routeProgress, setRouteProgress] = useState(false);
  const [supportSession, setSupportSession] = useState(activeSupportSession());
  const profileRef = useRef<HTMLDivElement>(null);
  const notificationsRef = useRef<HTMLDivElement>(null);
  const feedQuery = useNotificationFeed({ limit: 8 });
  const unreadCountQuery = useUnreadNotificationCount(Boolean(user));
  const markRead = useMarkNotificationRead();
  const markAllRead = useMarkAllNotificationsRead();
  const notifications = feedQuery.data?.data ?? [];
  const unreadCount = unreadCountQuery.data ?? feedQuery.data?.unreadCount ?? 0;
  const { data: subscription } = useSubscription(Boolean(user));
  // Downloads follow the plan: report_export is on Pro and Plus, not the trial.
  useEffect(() => {
    setExportAllowed(planAllows(subscription, 'reportExport'));
  }, [subscription]);

  const pageTitle = active ?? resolvePageTitle(location.pathname);
  const breadcrumbs = useBreadcrumbs();

  useEffect(() => {
    function close(e: MouseEvent) {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
      if (notificationsRef.current && !notificationsRef.current.contains(e.target as Node)) {
        setNotificationsOpen(false);
      }
    }
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  useEffect(() => {
    setProfileOpen(false);
    setNotificationsOpen(false);
    if (isMobile) {
      setMobileSidebarOpen(false);
    }
  }, [isMobile, location.pathname]);

  useEffect(() => {
    const update = () => setSupportSession(activeSupportSession());
    window.addEventListener('support-session-changed', update);
    return () => window.removeEventListener('support-session-changed', update);
  }, []);

  useEffect(() => {
    setRouteProgress(true);
    const timer = window.setTimeout(() => setRouteProgress(false), 450);
    return () => window.clearTimeout(timer);
  }, [location.pathname]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSpotlightOpen(true);
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!isMobile) {
      setMobileSidebarOpen(false);
      setSidebarCollapsed(sidebarChoice ?? prefersCompactSidebar());
    }
  }, [isMobile]);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia(COMPACT_SIDEBAR_QUERY);
    const onChange = (event: MediaQueryListEvent) => { sidebarChoice = null; setSidebarCollapsed(event.matches); };
    mql.addEventListener?.('change', onChange);
    return () => mql.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    if (!isMobile || !mobileSidebarOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isMobile, mobileSidebarOpen]);

  async function handleLogout() {
    if (showLogoutSplash) return;
    setShowLogoutSplash(true);
    try { await api.post('/auth/logout'); } catch { /* best-effort server logout */ }
    delete api.defaults.headers.common.Authorization;
    resetClientSessionState(queryClient);
    clear();
    nav('/login', { replace: true });
  }

  const avatarUrl = user?.avatarUrl ?? null;

  return (
    <div className="workspace-shell flex min-h-screen bg-transparent text-foreground dark:text-slate-100">
      <CommandSpotlight open={spotlightOpen} onOpenChange={setSpotlightOpen} />
      <FeatureWalkthrough />
      <AiAssistant />
      {showLogoutSplash && <div className="fixed inset-0 z-100 flex items-center justify-center bg-background" role="status"><div className="flex items-center gap-3 text-sm"><Loader2 className="h-4 w-4 animate-spin" />Signing you out…</div></div>}
      <Sidebar
        collapsed={sidebarCollapsed}
        onCollapsedChange={(collapsed) => { sidebarChoice = collapsed; setSidebarCollapsed(collapsed); }}
        isMobile={isMobile}
        mobileOpen={mobileSidebarOpen}
        onMobileOpenChange={setMobileSidebarOpen}
        autoHide={autoHideSidebar}
        shown={sidebarShown}
        onPeek={peekSidebar}
        onPinnedChange={setPinned}
      />
      {/* Hidden sidebar: reaching the left edge brings it out. */}
      {autoHideSidebar && !sidebarShown && (
        <div
          aria-hidden="true"
          data-testid="sidebar-edge"
          className="no-print fixed inset-y-0 left-0 z-40 w-3 border-l-2 border-primary/15 transition-colors hover:border-primary/40"
          onMouseEnter={() => peekSidebar(true)}
        />
      )}

      <div
        className={cn(
          'flex min-h-screen min-w-0 flex-1 flex-col transition-[margin] duration-300 ease-in-out',
          !isMobile && !autoHideSidebar && (sidebarCollapsed ? 'md:ml-[72px]' : 'md:ml-[240px]'),
        )}
      >
        <header className="workspace-topbar sticky top-0 z-30 border-b border-border bg-card">
          <div className="flex h-16 items-center gap-2 px-4 sm:gap-3 sm:px-6">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              {/* Phones: opens the drawer. Desktop with the sidebar hidden: shows it, for
                  keyboard and touch users who can't hover the edge. */}
              {(isMobile || autoHideSidebar) && (
                <button
                  type="button"
                  data-sidebar-toggle
                  onClick={() => (isMobile ? setMobileSidebarOpen(true) : peekSidebar(!sidebarPeek))}
                  className="rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground dark:text-muted-foreground dark:hover:bg-slate-800 dark:hover:text-slate-100"
                  aria-label="Open navigation"
                >
                  <Menu className="h-5 w-5" aria-hidden="true" />
                </button>
              )}
              <ApplicationLauncher />
              <div className="erp-header-breadcrumb hidden min-w-0 lg:block">{breadcrumbs.items.length ? <Breadcrumbs items={breadcrumbs.items} /> : <span className="text-sm font-medium">{pageTitle}</span>}</div>
            </div>

            <OrganisationIdBadge className="hidden shrink-0 xl:flex" />

            <div className="flex flex-1 items-center justify-end gap-2 sm:gap-3">
              <AppShellControls onOpenSpotlight={() => setSpotlightOpen(true)} />

              <ApprovalsInboxButton />

              <button
                type="button"
                onClick={() => setNotificationsOpen((open) => !open)}
                className="relative rounded-lg p-2 text-muted-foreground hover:bg-muted hover:text-foreground dark:text-muted-foreground dark:hover:bg-slate-800 dark:hover:text-slate-100"
                aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
                aria-expanded={notificationsOpen}
              >
                <Bell className="h-5 w-5" aria-hidden="true" />
                {unreadCount > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[11px] font-semibold leading-none text-white" aria-hidden="true">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </button>
              {notificationsOpen && (
                <>
                  <button
                    type="button"
                    aria-label="Close notifications"
                    onClick={() => setNotificationsOpen(false)}
                    className="fixed inset-0 z-30 bg-slate-900/25 dark:bg-black/40"
                  />
                  <div
                    ref={notificationsRef}
                    className="absolute right-2 top-14 z-40 w-96 max-w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border border-border bg-card shadow-2xl dark:border-slate-700 dark:bg-slate-900 sm:right-16 sm:max-w-[calc(100vw-2rem)]"
                  >
                    <div className="flex items-center justify-between border-b border-border px-4 py-3 dark:border-slate-700">
                      <p className="text-base font-semibold text-foreground dark:text-slate-100">Notifications</p>
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          className="text-xs font-medium text-primary hover:underline disabled:opacity-50"
                          onClick={() => markAllRead.mutate()}
                          disabled={markAllRead.isPending}
                        >
                          Mark all read
                        </button>
                      )}
                    </div>
                    <div className="max-h-[420px] overflow-y-auto">
                      {feedQuery.isLoading ? (
                        <div className="px-4 py-10 text-center text-sm text-muted-foreground">Loading…</div>
                      ) : notifications.length === 0 ? (
                        <div className="px-4 py-10 text-center text-sm text-muted-foreground">
                          You&apos;re all caught up.
                        </div>
                      ) : (
                        notifications.map((n) => {
                          const { Icon, badgeClass } = notificationVisual(n.type, n.priority);
                          return (
                            <button
                              key={n.id}
                              type="button"
                              onClick={() => {
                                if (!n.isRead) markRead.mutate(n.id);
                                if (n.deepLink) {
                                  setNotificationsOpen(false);
                                  nav(n.deepLink);
                                }
                              }}
                              className={cn(
                                'flex w-full items-start gap-3 border-b border-border px-4 py-3.5 text-left last:border-b-0 hover:bg-muted dark:border-slate-800 dark:hover:bg-slate-800/80',
                                !n.isRead && 'bg-blue-50/60 dark:bg-slate-800/50',
                              )}
                            >
                              <span className={cn('mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full', badgeClass)}>
                                <Icon className="h-[18px] w-[18px]" />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block text-sm font-semibold text-foreground dark:text-slate-100">
                                  {n.title}
                                </span>
                                <span className="mt-0.5 block text-sm text-muted-foreground dark:text-muted-foreground">
                                  {n.message}
                                </span>
                                <span className="mt-1 block text-xs text-muted-foreground dark:text-muted-foreground">
                                  {timeAgo(n.createdAt)}
                                </span>
                              </span>
                              {!n.isRead && (
                                <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-blue-500" aria-hidden="true" />
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setNotificationsOpen(false);
                        nav('/notifications');
                      }}
                      className="block w-full border-t border-border px-4 py-3 text-center text-sm font-semibold text-primary hover:bg-muted dark:border-slate-700 dark:hover:bg-slate-800/80"
                    >
                      View All Notifications
                    </button>
                  </div>
                </>
              )}

              <div className="relative" ref={profileRef}>
                <button
                  type="button"
                  onClick={() => setProfileOpen((open) => !open)}
                  className="flex items-center gap-2 rounded-xl p-1.5 hover:bg-muted dark:hover:bg-slate-800"
                  aria-label={user?.name ? `${user.name}, account menu` : 'Account menu'}
                  aria-expanded={profileOpen}
                >
                  <div className="erp-avatar flex h-8 w-8 items-center justify-center rounded-full bg-accent text-sm text-primary">
                    {avatarUrl ? (
                      <img
                        src={avatarUrl}
                        alt={`${user?.name ?? 'User'} avatar`}
                        className="h-8 w-8 rounded-full object-cover"
                      />
                    ) : (
                      <span aria-hidden="true">{(user?.name ?? 'User').split(' ').map((part) => part[0]).slice(0, 2).join('').toUpperCase()}</span>
                    )}
                  </div>
                  <div className="hidden text-left md:block">
                    <div className="text-sm font-medium leading-tight text-foreground dark:text-slate-100">{user?.name}</div>
                    <div className="text-xs text-muted-foreground dark:text-muted-foreground">{(user?.workspaces?.length ?? 0) > 1 ? activeWorkspace(user?.workspaces)?.companyName ?? roleDisplayLabel(user?.role) : roleDisplayLabel(user?.role)}</div>
                  </div>
                  <ChevronDown className="hidden h-4 w-4 text-muted-foreground md:block" aria-hidden="true" />
                </button>

                {profileOpen && (
                  <div className="absolute right-0 top-full mt-2 w-64 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-border bg-card shadow-2xl dark:border-slate-700 dark:bg-slate-900">
                    <div className="border-b border-border px-4 py-3 dark:border-slate-700">
                      <div className="text-sm font-medium text-foreground dark:text-slate-100">{user?.name}</div>
                      <div className="text-xs text-muted-foreground">{user?.email}</div>
                      {(activeWorkspace(user?.workspaces) || user?.shop) && (
                        <div className="mt-0.5 text-xs text-primary">
                          {[activeWorkspace(user?.workspaces)?.companyName, user?.shops?.find((s) => s.id === user?.shopId)?.shopName ?? user?.shop?.shopName].filter(Boolean).join(' · ')}
                        </div>
                      )}
                    </div>
                    <WorkspaceSwitcher />
                    <ShopSwitcher />
                    <ProfileMenuLinks
                      variant="header"
                      onNavigate={(path) => {
                        setProfileOpen(false);
                        nav(path);
                      }}
                      onLogout={handleLogout}
                      onClose={() => setProfileOpen(false)}
                    />
                  </div>
                )}
              </div>
            </div>
          </div>

          <ModuleNavigation />
        </header>

        <main className="flex min-w-0 flex-1 flex-col p-4 sm:p-6">
          <RouteProgressBar active={routeProgress} />
          <div className="mx-auto w-full max-w-[1400px] flex-1">
            {supportSession && <div className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-amber-400/70 bg-amber-950/30 px-3 py-2 text-sm text-amber-950 dark:text-amber-100"><span><strong>Limited support access is active.</strong> {supportSession.tenantName && `Tenant: ${supportSession.tenantName}. `}{supportSession.operatorName && `Operator: ${supportSession.operatorName}. `}{supportSession.purpose && `Purpose: ${supportSession.purpose}. `}{supportSession.permissions?.length ? `Scope: ${supportSession.permissions.join(', ')}. ` : ''}{supportSession.expiresAt && `Expires: ${new Date(supportSession.expiresAt).toLocaleString()}. `}Every request is tenant-scoped and audited.</span><button type="button" className="font-medium underline" onClick={() => { clearActiveSupportSessionId(); setSupportSession(null); }}>End local session</button></div>}
            <TrialUpgradeBanner subscription={subscription} />
            <AccountSecurityBanner />
            <PageTransition routeKey={location.pathname}>{children}</PageTransition>
          </div>
          <AppFooter />
        </main>
      </div>

      <Toaster />
    </div>
  );
}
