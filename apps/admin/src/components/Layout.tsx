import { useQueryClient } from '@tanstack/react-query';
import { Link, Outlet, useNavigate } from 'react-router-dom';
import { markSignedOut, useSession } from '@/lib/session';

export function Layout() {
  const user = useSession((s) => s.user);
  const clear = useSession((s) => s.clear);
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  // Ends the console's session in this tab only. The main app's session (shared when the
  // console is served at /admin) stays signed in; markSignedOut stops the login page reusing it.
  const signOut = () => {
    markSignedOut();
    clear();
    queryClient.clear();
    navigate('/login', { replace: true });
  };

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
            <button type="button" onClick={signOut} className="rounded-md border border-slate-300 px-3 py-1.5 hover:bg-slate-100">
              Sign out
            </button>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        <Outlet />
      </main>
    </div>
  );
}
