import type { ReactNode } from 'react';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HrNoScreenshots } from '@/components/hr/HrParts';
import { HrPayrollTabs } from '@/components/hr/HrPayrollTabs';
import { EmptyState } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { usePayRights, usePaySetup } from '@/hooks/use-hr-payroll';
import { getApiErrorMessage } from '@/lib/api-error';
import { openHrAddress, returnToHrAddress } from '@/lib/hr/open-page';
import { isStarted, type PaySetup, type StartedSetup } from '@/lib/hr/pay-types';
import { NOT_STARTED, offText, tabOf, whyNotPayPage, type NewPayPage, type PayPage } from '@/lib/hr/payroll-pages';

/** In front of every page of payroll, inside its Screen. Which page it is says whom it is for and what stands there instead (lib/hr/payroll-pages). */
type Props<Page extends PayPage, Setup> = {
  page: Page;
  /** False on a page behind the one with the tabs, such as one advance. */
  hasTabs?: boolean;
  children: (setup: Setup) => ReactNode;
};

const openPayroll = () => returnToHrAddress('/hr/payroll');

/** A page that both payrolls have. `setup`: null for the one of before, and while the new one is switched off. */
export function HrPayrollGate({ page, hasTabs = true, children }: Props<PayPage, PaySetup | null>) {
  const { holds } = useHrRights();
  const { sees, isOwner } = usePayRights();
  const whyNot = whyNotPayPage(page, { holds, isOwner });
  const { data: setup, isError, error, refetch } = usePaySetup('', whyNot === null);
  if (whyNot) return <EmptyState icon="lock-closed-outline" title={whyNot.title} message={whyNot.body} {...(sees ? { actionLabel: 'Open payroll', onAction: openPayroll } : {})} />;
  const tab = hasTabs ? tabOf(page) : undefined;
  return (
    <>
      <HrNoScreenshots />
      {setup === undefined ? (
        isError ? <ErrorState message={getApiErrorMessage(error, 'Could not load payroll.')} onRetry={() => void refetch()} /> : <DetailSkeleton />
      ) : (
        <>
          {tab ? <HrPayrollTabs tab={tab} setup={setup} /> : null}
          {children(setup)}
        </>
      )}
    </>
  );
}

/** A page that only the new payroll has, whether it has started or not. */
export function HrNewPayroll({ page, hasTabs, children }: Props<NewPayPage, PaySetup>) {
  const { title, body } = offText(page);
  return (
    <HrPayrollGate page={page} hasTabs={hasTabs}>
      {(setup) => (setup ? children(setup) : <EmptyState icon="document-text-outline" title={title} message={body} actionLabel="Open payroll" onAction={openPayroll} />)}
    </HrPayrollGate>
  );
}

/** The same once the new payroll has its first month: before it there is no run and no cut. */
export function HrPayrollStarted({ page, hasTabs, children }: Props<NewPayPage, StartedSetup>) {
  return (
    <HrNewPayroll page={page} hasTabs={hasTabs}>
      {(setup) => (isStarted(setup) ? children(setup) : <EmptyState icon="calendar-outline" title={NOT_STARTED.title} message={NOT_STARTED.body} actionLabel="Open Pay setup" onAction={() => openHrAddress('/hr/payroll/setup')} />)}
    </HrNewPayroll>
  );
}
