import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useSession } from '@/lib/session';

/**
 * UI gate only: every /platform API route is also behind PlatformAdminGuard on the
 * server, so a forged client flag gets nothing but 403s.
 */
export function RequirePlatformAdmin() {
  const { accessToken, user, reason } = useSession();
  const location = useLocation();
  if (!accessToken || !user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  // The server refuses this admin until two-step verification is on; say so instead of a page of 403s.
  if (!user.isPlatformAdmin || reason === 'mfa_required') return <Navigate to="/access-denied" replace />;
  return <Outlet />;
}
