import type { ReactNode } from 'react';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { EmptyState } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrAttendanceOn } from '@/hooks/use-hr-approvals';
import { getApiErrorMessage } from '@/lib/api-error';
import { NOT_FOR_YOU, NOT_SWITCHED_ON } from '@/lib/hr/attendance-words';

/** Shows a page of attendance to the Owner and HR, once the company has attendance. Everybody else is told why not. */
export function HrAttendanceOnly({ children }: { children: ReactNode }) {
  const { answersApprovals } = useHrRights();
  const attendance = useHrAttendanceOn(answersApprovals);
  if (!answersApprovals) return <EmptyState icon="lock-closed-outline" {...NOT_FOR_YOU} />;
  if (attendance.data === true) return children;
  if (attendance.data === false) return <EmptyState icon="time-outline" {...NOT_SWITCHED_ON} />;
  return attendance.isError ? <ErrorState message={getApiErrorMessage(attendance.error, 'Could not load attendance.')} onRetry={() => void attendance.refetch()} /> : <DetailSkeleton />;
}
