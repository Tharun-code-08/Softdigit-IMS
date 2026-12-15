import { useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { AccountMenu } from '@/components/shell/AccountMenu';
import { GlobalSearch } from '@/components/shell/GlobalSearch';
import { NotificationBell } from '@/components/shell/NotificationBell';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { NAV_GROUPS } from '@/lib/navigation';

const NESTED_PARENTS = new Set(NAV_GROUPS.flatMap((g) => g.items).filter((a, _i, all) => all.some((b) => b.to.startsWith(`${a.to}/`))).map((a) => a.to));
import { useSession } from '@/lib/session';
import { authApi } from '@/lib/platform-api';
import { SupportAccessBanner } from './SupportAccessBanner';

function SideNav({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav aria-label="Platform" className="space-y-5 px-3 py-4 text-sm">
      {NAV_GROUPS.map((group) => (
        <div key={group.label}>
          <p className="px-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{group.label}</p>
          <ul className="mt-1.5 space-y-0.5">
            {group.items.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  // Exact match only where another item lives under this path (System health vs Queues and jobs);
                  // elsewhere a detail page such as /tenants/:id keeps its section highlighted.
                  end={NESTED_PARENTS.has(item.to)}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    clsx('block rounded-md px-2 py-1.5', isActive ? 'bg-slate-200 font-medium text-slate-900' : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900')
                  }
                >
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

const Brand = () => (
  <Link to="/tenants" className="font-semibold tracking-tight text-slate-900">
    SoftDigit <span className="text-slate-500">Control Center</span>
  </Link>
);

export function Layout() {
  const user = useSession((s) => s.user);
  const clear = useSession((s) => s.clear);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [drawer, setDrawer] = useState(false);

  // Close the mobile menu when the page changes (a link inside it, the back button, global search).
  useEffect(() => setDrawer(false), [pathname]);
  useEffect(() => {
    if (!drawer) return;
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setDrawer(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawer]);

  const signOut = async () => {
    // End the server session first (while the token is still held), then the screen; a failure still signs out here.
    await authApi.logout().catch(() => undefined);
    clear();
    queryClient.clear();
    navigate('/login', { replace: true });
  };

  return (
    <div className="min-h-screen lg:flex">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[70] focus:rounded focus:bg-white focus:px-3 focus:py-2 focus:shadow">
        Skip to content
      </a>
      <aside className="hidden w-60 shrink-0 border-r border-slate-200 bg-slate-50 lg:block">
        <div className="sticky top-0 max-h-screen overflow-y-auto">
          <div className="flex h-14 items-center border-b border-slate-200 px-5">
            <Brand />
          </div>
          <SideNav />
        </div>
      </aside>

      {drawer && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setDrawer(false)} aria-hidden="true" />
          <div id="mobile-nav" className="absolute inset-y-0 left-0 w-64 overflow-y-auto bg-slate-50 shadow-xl">
            <div className="flex h-14 items-center justify-between border-b border-slate-200 px-4">
              <Brand />
              <button type="button" onClick={() => setDrawer(false)} aria-label="Close menu" className="rounded-md p-2 text-slate-600 hover:bg-slate-100">
                ×
              </button>
            </div>
            <SideNav onNavigate={() => setDrawer(false)} />
          </div>
        </div>
      )}

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
          <div className="flex h-14 items-center gap-3 px-4 sm:px-6">
            <button
              type="button"
              onClick={() => setDrawer(true)}
              aria-label="Open menu"
              aria-expanded={drawer}
              aria-controls="mobile-nav"
              className="rounded-md p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
            <div className="min-w-0 flex-1">
              <GlobalSearch />
            </div>
            <NotificationBell />
            <AccountMenu user={user} onSignOut={signOut} />
          </div>
        </header>
        <SupportAccessBanner />
        <main id="main" tabIndex={-1} className="mx-auto max-w-6xl px-4 py-6 outline-none sm:px-6 sm:py-8">
          <ErrorBoundary key={pathname}>
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
}
