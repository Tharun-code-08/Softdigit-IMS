import type { ReactNode } from 'react';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { EmptyState } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrAttendanceOn } from '@/hooks/use-hr-approvals';
import { getApiErrorMessage } from '@/lib/api-error';
import { NOT_FOR_YOU, NOT_SWITCHED_ON } from '@/lib/hr/attendance-words';

/**
 * Shows a page of attendance to the Owner and HR, once the company has attendance. Everybody else is told why not. `forReaders`: a
 * page of the roster, which is there for whoever may see staff records. It leaves out by itself what they cannot change (useHrMayPlan).
 */
export function HrAttendanceOnly({ forReaders = false, children }: { forReaders?: boolean; children: ReactNode }) {
  const { answersApprovals, holds } = useHrRights();
  const maySee = forReaders ? holds('employee:read') : answersApprovals;
  const attendance = useHrAttendanceOn(maySee);
  if (!maySee) return forReaders ? <EmptyState icon="lock-closed-outline" message="The roster is for the people who may see staff records." /> : <EmptyState icon="lock-closed-outline" {...NOT_FOR_YOU} />;
  if (attendance.data === true) return children;
  if (attendance.data === false) return <EmptyState icon="time-outline" {...NOT_SWITCHED_ON} />;
  return attendance.isError ? <ErrorState message={getApiErrorMessage(attendance.error, 'Could not load attendance.')} onRetry={() => void attendance.refetch()} /> : <DetailSkeleton />;
}
