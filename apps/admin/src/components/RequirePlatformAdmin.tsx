import { useEffect, useState } from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { authApi, hasSessionCookie } from '@/lib/platform-api';
import { useSession } from '@/lib/session';

/**
 * The console has no sign-in page. It opens for the account already signed in to SoftDigit in
 * this browser when the server lists it in PLATFORM_ADMIN_EMAILS; everyone else (another
 * account, or nobody signed in) gets the error page. A non-admin's token is never kept here.
 *
 * UI gate only: every /platform API route is also behind PlatformAdminGuard on the server,
 * so a forged client flag gets nothing but 403s.
 */
export function RequirePlatformAdmin() {
  const { accessToken, user, setSession } = useSession();
  const signedIn = Boolean(accessToken && user);
  // No session cookie at all: refuse at once, without asking the server or showing a spinner.
  const [denied, setDenied] = useState(() => !signedIn && !hasSessionCookie());

  useEffect(() => {
    if (signedIn) return;
    if (!hasSessionCookie()) {
      setDenied(true);
      return;
    }
    let active = true;
    authApi.resumeSession().then(
      (session) => {
        if (!active) return;
        if (session?.user.isPlatformAdmin) setSession(session.accessToken, session.user);
        else setDenied(true);
      },
      () => {
        if (active) setDenied(true);
      },
    );
    return () => {
      active = false;
    };
  }, [signedIn, setSession]);

  if (signedIn) return user!.isPlatformAdmin ? <Outlet /> : <Navigate to="/access-denied" replace />;
  if (denied) return <Navigate to="/access-denied" replace />;
  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <p role="status" className="text-sm text-slate-600">Loading…</p>
    </div>
  );
}
