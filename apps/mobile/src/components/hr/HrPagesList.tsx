import { router } from 'expo-router';
import { ListGroup } from '@/components/ListGroup';
import { StaleNotice } from '@/components/StaleNotice';
import { Badge, IconCircle, ListRow } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrApprovalCounts } from '@/hooks/use-hr-approvals';
import { usePayStart } from '@/hooks/use-hr-employee-facts';
import type { useHrPages } from '@/hooks/use-hr-pages';
import { waitingWords } from '@/lib/hr/approval-counts';
import { openHrWebsite } from '@/lib/hr/open-page';

const TEXT = {
  title: 'Pages of HR',
  countFailed: 'Could not load how many wait',
  pagesFailed: 'Could not load every page of HR.',
  website: 'HR on the website',
  rest: 'The same pages, in the browser',
  payReports: 'Attendance, late, absent, joiners and leavers, the salary register and cost by shop',
};

/** Every HR page of this app that is for whoever is signed in, with how many wait in Approvals, and the way to the website. */
export function HrPagesList({ pages: { links, hasApprovals, retry }, isInFront }: { pages: ReturnType<typeof useHrPages>; /** Nothing is asked behind another page. */ isInFront: boolean }) {
  const counts = useHrApprovalCounts({ enabled: isInFront && hasApprovals });
  const waiting = counts.data?.total ?? 0;
  // Those about pay come with the new payroll.
  const { holds } = useHrRights();
  const hasPayReports = !!usePayStart(isInFront && holds('payroll:read')).data && holds('payroll:read');
  const line = counts.data ? waitingWords(waiting) : counts.isError ? TEXT.countFailed : undefined;
  return (
    <>
      {retry ? <StaleNotice message={TEXT.pagesFailed} onRetry={retry} /> : null}
      <ListGroup title={TEXT.title}>
        {links.map(({ id, icon, label, description, route }) => {
          const hasCount = id === 'hr-approvals';
          const waits = hasCount && waiting > 0;
          return (
            <ListRow
              key={id}
              left={<IconCircle name={icon} tone={waits ? 'warning' : 'default'} size={36} />}
              title={label}
              subtitle={(hasCount ? line : id === 'hr-reports' && hasPayReports ? TEXT.payReports : undefined) ?? description}
              right={waits ? <Badge label={String(waiting)} tone="primary" /> : undefined}
              onPress={() => router.push(route)}
            />
          );
        })}
        <ListRow left={<IconCircle name="globe-outline" tone="default" size={36} />} title={TEXT.website} subtitle={TEXT.rest} onPress={() => openHrWebsite('/hr')} />
      </ListGroup>
    </>
  );
}
