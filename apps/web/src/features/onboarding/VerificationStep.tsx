import { useState } from 'react';
import { toast } from 'sonner';
import { apiError, useCompleteOnboarding, useVerificationChecks, useVerify, type OnboardingState, type VerificationCheck } from '@/api/onboarding';
import { ConfirmDialog, LoadingSkeleton } from '@/components/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AlertTriangle, CheckCircle2, XCircle } from '@/components/ui/icons';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatRegionalDate } from '@/lib/format-money';

const ICON = { pass: CheckCircle2, warn: AlertTriangle, fail: XCircle } as const;
const TONE = { pass: 'text-green-600', warn: 'text-amber-600', fail: 'text-destructive' } as const;
const STATUS_TEXT = { pass: 'passed', warn: 'warning', fail: 'failed' } as const;

/** Step 5: the go-live checks, run on the server against real data, then completion. */
export function VerificationStep({ state }: { state: OnboardingState }) {
  const checks = useVerificationChecks();
  const verify = useVerify();
  const complete = useCompleteOnboarding();
  const [confirming, setConfirming] = useState(false);
  const list: VerificationCheck[] = verify.data?.checks ?? checks.data?.checks ?? [];
  const passed = verify.data?.passed ?? checks.data?.passed ?? false;
  const done = state.status === 'COMPLETED';

  const runVerify = async () => {
    try {
      const result = await verify.mutateAsync();
      if (result.passed) toast.success('All checks passed');
      else toast.warning('Some checks need attention');
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Could not run the checks'));
    }
  };

  const finish = async () => {
    try {
      await complete.mutateAsync();
      toast.success('Onboarding complete. You are live.');
      setConfirming(false);
    } catch (err) {
      const e = apiError(err);
      toast.error(e.code === 'ONBOARDING_REQUIREMENTS_NOT_MET' ? 'Some requirements are no longer met; see the checks.' : getApiErrorMessage(err, 'Could not complete onboarding'));
      setConfirming(false);
      checks.refetch();
    }
  };

  return (
    <div className="space-y-4">
      {checks.isLoading ? (
        <LoadingSkeleton rows={6} />
      ) : checks.error ? (
        <p className="text-sm text-destructive" role="alert">
          {getApiErrorMessage(checks.error, 'Could not load the checks')}
        </p>
      ) : (
        <ul className="divide-y rounded-lg border" aria-label="Go-live checks">
          {list.map((c) => {
            const Icon = ICON[c.status];
            return (
              <li key={c.key} className="flex gap-3 p-3">
                <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${TONE[c.status]}`} aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-sm font-medium">
                    {c.label} <span className="sr-only">({STATUS_TEXT[c.status] ?? c.status})</span>
                  </p>
                  <p className="text-sm text-muted-foreground">{c.detail}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {done ? (
          <Badge variant="success">Completed on {state.completedAt ? formatRegionalDate(state.completedAt) : ''}</Badge>
        ) : (
          <p className="text-sm text-muted-foreground">{passed ? 'Every required check passes.' : 'Fix the failing checks, then run them again.'}</p>
        )}
        {state.canManage && !done && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={runVerify} disabled={verify.isPending}>
              {verify.isPending ? 'Checking…' : 'Run checks again'}
            </Button>
            <Button onClick={() => setConfirming(true)} disabled={!passed || complete.isPending}>
              Complete onboarding
            </Button>
          </div>
        )}
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Complete onboarding?"
        description="The checks run once more on the server. You can still change configuration and import data afterwards."
        confirmLabel="Complete onboarding"
        loading={complete.isPending}
        onConfirm={finish}
      />
    </div>
  );
}
