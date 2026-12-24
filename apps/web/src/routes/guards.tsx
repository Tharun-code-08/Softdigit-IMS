import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { FeatureGate } from '@/components/FeatureGate';
import { PageFallback } from '@/components/shared/page-fallback';
import { moduleKeyForPath } from '@/lib/module-routes';
import { onboardingPath } from '@/lib/onboarding-route';
import { hasPermission } from '@/lib/permissions';
import { worksOnlyForHr } from '@/lib/roles';
import { useAuthStore } from '@/store/authStore';

/** What opens for somebody who works only for HR: the HR pages, their account and their notifications. */
const FOR_HR_ALONE = /^\/(hr(\/.*)?|settings\/?|notifications\/?)$/;

export function Protected({ children, module, alsoNeeds }: { children: ReactNode; module?: string | null; alsoNeeds?: readonly string[] }) {
  const { pathname } = useLocation();
  const initialized = useAuthStore((s) => s.initialized);
  const token = useAuthStore((s) => s.accessToken);
  const user = useAuthStore((s) => s.user);
  if (!initialized) {
    return <PageFallback />;
  }
  if (!token || !user) return <Navigate to="/login" replace state={{ from: window.location.pathname + window.location.search }} />;
  // Unfinished onboarding (about you, plan, or required two-step setup) comes first; the API enforces it too.
  const onboarding = onboardingPath(user.onboardingStage);
  if (onboarding) return <Navigate to={onboarding} replace />;
  if (worksOnlyForHr(user) && !FOR_HR_ALONE.test(pathname)) return <Navigate to="/hr" replace />;
  // Every module page: a module the organisation's config switched off is not reachable by URL either.
  return <FeatureGate module={module === undefined ? moduleKeyForPath(pathname) : module} alsoNeeds={alsoNeeds}>{children}</FeatureGate>;
}

/** Admin pages (apps plan S8b): each needs its own permission; the API checks it too. */
export function PermissionOnly({ permission, children }: { permission: string; children: ReactNode }) {
  const user = useAuthStore((s) => s.user);
  if (!hasPermission(user, permission)) {
    return <Navigate to="/access-denied" replace />;
  }
  return <>{children}</>;
}
