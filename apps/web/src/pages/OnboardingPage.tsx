import { Link } from 'react-router-dom';
import { useOnboarding } from '@/api/onboarding';
import { AppLayout } from '@/components/AppLayout';
import { LoadingSkeleton, PageHeader } from '@/components/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { AlertTriangle, ArrowRight, CheckCircle2, FileSpreadsheet, Shapes } from '@/components/ui/icons';
import { ChecklistPanel } from '@/features/onboarding/ChecklistPanel';
import { ProgressBar } from '@/features/onboarding/shared';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatRegionalDate } from '@/lib/format-money';

const STEP_LABELS: Record<string, string> = {
  business: 'Business information',
  configuration: 'Business configuration',
  template: 'Industry template',
  data: 'Initial data',
  verification: 'Verification',
};

/** Onboarding dashboard: progress, where to resume, and the checklist. */
export function OnboardingPage() {
  const { data, isLoading, error, refetch } = useOnboarding();

  return (
    <AppLayout>
      <PageHeader title="Get started" description="Set up your organisation, bring in your data and go live." />
      {isLoading ? (
        <LoadingSkeleton />
      ) : error || !data ? (
        <Card>
          <CardContent className="flex flex-col items-start gap-3 py-6">
            <p className="flex items-center gap-2 text-sm text-destructive" role="alert">
              <AlertTriangle className="h-4 w-4" /> {getApiErrorMessage(error, 'Could not load onboarding')}
            </p>
            <Button variant="outline" onClick={() => refetch()}>
              Try again
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-6">
          <Card>
            <CardContent className="grid gap-4 py-5 md:grid-cols-[1fr_auto] md:items-center">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  {data.status === 'COMPLETED' ? (
                    <Badge variant="success">
                      <CheckCircle2 className="mr-1 h-3.5 w-3.5" /> Onboarding complete
                    </Badge>
                  ) : (
                    <Badge variant="info">In progress · resume at {STEP_LABELS[data.currentStep] ?? data.currentStep}</Badge>
                  )}
                  {!data.canManage && <Badge variant="outline">View only</Badge>}
                </div>
                <ProgressBar value={data.tasks.filter((t) => t.satisfied).length} max={data.tasks.length} label={`${data.progress}% of setup tasks done`} />
                {data.completedAt && <p className="text-sm text-muted-foreground">Went live on {formatRegionalDate(data.completedAt)}.</p>}
              </div>
              {data.canManage && data.status !== 'COMPLETED' && (
                <Button asChild size="lg">
                  <Link to={`/onboarding/setup?step=${data.currentStep}`}>
                    Continue setup <ArrowRight />
                  </Link>
                </Button>
              )}
            </CardContent>
          </Card>

          <div className="grid gap-4 md:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Shapes className="h-4 w-4" /> Industry templates
                </CardTitle>
                <CardDescription>Start from a configuration made for your industry. You preview every change before it goes live.</CardDescription>
              </CardHeader>
              <CardContent>
                <Button asChild variant="outline">
                  <Link to="/onboarding/templates">Browse templates</Link>
                </Button>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <FileSpreadsheet className="h-4 w-4" /> Import centre
                </CardTitle>
                <CardDescription>Bring in products, suppliers, customers, opening stock and balances from CSV or Excel, with a preview before anything is written.</CardDescription>
              </CardHeader>
              <CardContent>
                <Button asChild variant="outline">
                  <Link to="/imports">Open import centre</Link>
                </Button>
              </CardContent>
            </Card>
          </div>

          <section aria-labelledby="checklist-heading" className="space-y-3">
            <h2 id="checklist-heading" className="text-base font-semibold">
              Checklist
            </h2>
            <ChecklistPanel tasks={data.tasks} canManage={data.canManage} />
          </section>
        </div>
      )}
    </AppLayout>
  );
}

export default OnboardingPage;
