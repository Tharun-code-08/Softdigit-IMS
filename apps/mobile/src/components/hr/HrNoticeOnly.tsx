import type { ReactNode } from 'react';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { EmptyState } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrNoticeOn } from '@/hooks/use-hr-notice';
import { getApiErrorMessage } from '@/lib/api-error';
import { NOTICE_WORDS } from '@/lib/hr/notice-text';

/** What is about the privacy notice, once the company has it. */
export function HrNoticeOnly({ children }: { children: ReactNode }) {
  const mayRead = useHrRights().holds('employee:write');
  const isOn = useHrNoticeOn(mayRead);
  if (!mayRead) return <EmptyState icon="lock-closed-outline" message="The privacy notice is for the Owner and HR." />;
  if (isOn.data) return children;
  if (isOn.data === false) return <EmptyState icon="shield-checkmark-outline" {...NOTICE_WORDS.off} />;
  return isOn.isError ? <ErrorState message={getApiErrorMessage(isOn.error, 'Could not load the privacy notice.')} onRetry={() => void isOn.refetch()} /> : <DetailSkeleton />;
}
