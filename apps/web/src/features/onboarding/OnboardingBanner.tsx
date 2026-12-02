import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useOnboarding } from '@/api/onboarding';
import { Button } from '@/components/ui/button';
import { ArrowRight, X } from '@/components/ui/icons';
import { useAuthStore } from '@/store/authStore';
import { ProgressBar } from './shared';

/** Where a closed banner is remembered, per person and organisation, on this device. */
function dismissKey(userId: string | undefined, companyId: string | null | undefined) {
  return `softdigit:onboarding-banner:closed:${companyId ?? ''}:${userId ?? ''}`;
}
function readDismissed(key: string) {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

/**
 * Invites the people who run setup to resume it, until onboarding is complete. The close
 * button hides it on this device; setup stays open from "Get started" under More tools (/onboarding).
 */
export function OnboardingBanner() {
  const user = useAuthStore((s) => s.user);
  const canManage = !!user?.companyId && !!user.permissions?.some((p) => p === '*' || p === 'onboarding:manage');
  const { data } = useOnboarding(canManage);
  const key = dismissKey(user?.id, user?.companyId);
  const [closed, setClosed] = useState(() => readDismissed(key));
  if (!canManage || !data || data.status === 'COMPLETED' || closed) return null;
  const close = () => {
    try {
      localStorage.setItem(key, '1');
    } catch {
      // Storage blocked: it stays closed until the page reloads.
    }
    setClosed(true);
  };
  const done = data.tasks.filter((t) => t.satisfied).length;
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-primary/30 bg-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 flex-1 space-y-2">
        <p className="text-sm font-medium">Finish setting up your organisation</p>
        <ProgressBar value={done} max={data.tasks.length} label={`${data.progress}% done`} className="max-w-md" />
      </div>
      <div className="flex items-center gap-2">
        <Button asChild size="sm">
          <Link to="/onboarding">
            Resume setup <ArrowRight />
          </Link>
        </Button>
        <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground" onClick={close} aria-label="Close" title="Close">
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
