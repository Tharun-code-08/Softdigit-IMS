import { useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useOnboarding, useSetStep, type OnboardingStep, type OnboardingTask } from '@/api/onboarding';
import { AppLayout } from '@/components/AppLayout';
import { LoadingSkeleton, PageHeader } from '@/components/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ArrowLeft, ArrowRight, CheckCircle2 } from '@/components/ui/icons';
import { BusinessStep } from '@/features/onboarding/BusinessStep';
import { ChecklistPanel } from '@/features/onboarding/ChecklistPanel';
import { ConfigurationStep } from '@/features/onboarding/ConfigurationStep';
import { VerificationStep } from '@/features/onboarding/VerificationStep';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';

const STEPS: { key: OnboardingStep; label: string; description: string }[] = [
  { key: 'business', label: 'Business', description: 'Who you are, where you operate and how you are taxed.' },
  { key: 'configuration', label: 'Configuration', description: 'Stores, warehouses and the modules you use.' },
  { key: 'template', label: 'Template', description: 'An industry starting point, previewed before it applies.' },
  { key: 'data', label: 'Data', description: 'Products, parties, opening stock and balances.' },
  { key: 'verification', label: 'Verify', description: 'Go-live checks and completion.' },
];

function stepDone(step: OnboardingStep, tasks: OnboardingTask[]): boolean {
  const own = tasks.filter((t) => t.step === step);
  return own.length > 0 && own.every((t) => t.satisfied);
}

/** The guided setup wizard. The current step is in the URL and remembered for resuming. */
export function OnboardingSetupPage() {
  const [params, setParams] = useSearchParams();
  const { data, isLoading, error, refetch } = useOnboarding();
  const setStep = useSetStep();
  const requested = params.get('step') as OnboardingStep | null;
  const step: OnboardingStep = STEPS.some((s) => s.key === requested) ? requested! : data?.currentStep ?? 'business';
  const index = STEPS.findIndex((s) => s.key === step);

  // Remember where the user is, so the dashboard can resume there.
  useEffect(() => {
    if (data?.canManage && data.currentStep !== step && data.status !== 'COMPLETED') setStep.mutate(step);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, data?.canManage]);

  const go = (next: OnboardingStep) => setParams({ step: next });

  return (
    <AppLayout>
      <PageHeader title="Set up your organisation" description="Save as you go: you can leave and resume at any step." />
      {isLoading ? (
        <LoadingSkeleton />
      ) : error || !data ? (
        <div className="space-y-2" role="alert">
          <p className="text-sm text-destructive">{getApiErrorMessage(error, 'Could not load onboarding')}</p>
          <Button variant="outline" onClick={() => refetch()}>
            Try again
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
          <nav aria-label="Setup steps" className="min-w-0">
            <ol className="flex gap-2 overflow-x-auto lg:flex-col">
              {STEPS.map((s, i) => {
                const done = stepDone(s.key, data.tasks);
                return (
                  <li key={s.key}>
                    <button
                      type="button"
                      onClick={() => go(s.key)}
                      aria-current={s.key === step ? 'step' : undefined}
                      className={cn('flex w-full items-center gap-2 whitespace-nowrap rounded-md px-3 py-2 text-left text-sm', s.key === step ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}
                    >
                      <span className={cn('flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs', s.key === step && 'border-primary-foreground')}>
                        {done ? <CheckCircle2 className="h-4 w-4" /> : i + 1}
                      </span>
                      {s.label}
                      {done && <span className="sr-only"> (done)</span>}
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>

          <Card className="min-w-0">
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                Step {index + 1}: {STEPS[index].label}
                {stepDone(step, data.tasks) && <Badge variant="success">Done</Badge>}
              </CardTitle>
              <CardDescription>{STEPS[index].description}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              {step === 'business' && <BusinessStep state={data} onSaved={() => go('configuration')} />}
              {step === 'configuration' && <ConfigurationStep canManage={data.canManage} />}
              {step === 'template' && (
                <div className="space-y-4">
                  <p className="text-sm text-muted-foreground">Pick a template for your industry. You see exactly what it changes, and nothing goes live until you publish.</p>
                  <Button asChild>
                    <Link to="/onboarding/templates">Open the template gallery</Link>
                  </Button>
                  <ChecklistPanel tasks={data.tasks.filter((t) => t.step === 'template')} canManage={data.canManage} />
                </div>
              )}
              {step === 'data' && (
                <div className="space-y-4">
                  <p className="text-sm text-muted-foreground">
                    Import each kind of data from CSV or Excel, or skip what you will enter by hand. A step only counts as done when its import has completed, not when a file is uploaded.
                  </p>
                  <ChecklistPanel tasks={data.tasks.filter((t) => t.step === 'data')} canManage={data.canManage} />
                </div>
              )}
              {step === 'verification' && <VerificationStep state={data} />}

              <div className="flex justify-between border-t pt-4">
                <Button variant="ghost" disabled={index === 0} onClick={() => go(STEPS[index - 1].key)}>
                  <ArrowLeft /> Back
                </Button>
                {index < STEPS.length - 1 && (
                  <Button variant="outline" onClick={() => go(STEPS[index + 1].key)}>
                    Next <ArrowRight />
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </AppLayout>
  );
}

export default OnboardingSetupPage;
