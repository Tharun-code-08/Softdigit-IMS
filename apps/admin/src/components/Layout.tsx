import { Link, Outlet } from 'react-router-dom';
import { isMountedInMainApp, useSession } from '@/lib/session';

export function Layout() {
  const user = useSession((s) => s.user);

  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-6">
          <Link to="/tenants" className="font-semibold tracking-tight">
            SoftDigit <span className="text-slate-600">Platform Admin</span>
          </Link>
          <nav aria-label="Platform" className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <Link to="/tenants" className="inline-flex min-h-6 items-center hover:underline">Tenants</Link>
            <Link to="/usage" className="inline-flex min-h-6 items-center hover:underline">Operational usage</Link>
            <Link to="/emails" className="inline-flex min-h-6 items-center hover:underline">Email designs</Link>
            <span className="hidden max-w-[16rem] truncate text-slate-600 sm:inline" title={user?.email}>{user?.email}</span>
            {/* No sign-out here: the console runs on the main app's session; sign out there. */}
            {isMountedInMainApp() && (
              <a href="/" className="rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-100">
                Back to SoftDigit
              </a>
            )}
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        <Outlet />
      </main>
    </div>
  );
}
