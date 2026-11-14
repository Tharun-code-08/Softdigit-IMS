import { Link } from 'react-router-dom';
import { useOnboarding } from '@/api/onboarding';
import { Button } from '@/components/ui/button';
import { ArrowRight } from '@/components/ui/icons';
import { useAuthStore } from '@/store/authStore';
import { ProgressBar } from './shared';

/** Invites the people who run setup to resume it, until onboarding is complete. */
export function OnboardingBanner() {
  const user = useAuthStore((s) => s.user);
  const canManage = !!user?.companyId && !!user.permissions?.some((p) => p === '*' || p === 'onboarding:manage');
  const { data } = useOnboarding(canManage);
  if (!canManage || !data || data.status === 'COMPLETED') return null;
  const done = data.tasks.filter((t) => t.satisfied).length;
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-primary/30 bg-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 flex-1 space-y-2">
        <p className="text-sm font-medium">Finish setting up your organisation</p>
        <ProgressBar value={done} max={data.tasks.length} label={`${data.progress}% done`} className="max-w-md" />
      </div>
      <Button asChild size="sm">
        <Link to="/onboarding">
          Resume setup <ArrowRight />
        </Link>
      </Button>
    </div>
  );
}
