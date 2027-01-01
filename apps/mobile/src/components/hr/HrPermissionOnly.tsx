import type { ReactNode } from 'react';
import { router, type Href } from 'expo-router';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { EmptyState } from '@/components/ui';
import { useHrSettingKeys } from '@/hooks/use-hr-setup';
import { useHrPermissionOn } from '@/hooks/use-hr-leave';
import { getApiErrorMessage } from '@/lib/api-error';

/** What is about permission, once the company has it beside leave. */
export function HrPermissionOnly({ children }: { children: ReactNode }) {
  const isOn = useHrPermissionOn();
  const settings = useHrSettingKeys();
  if (isOn) return children;
  if (isOn === false) {
    return (
      <EmptyState icon="time-outline" title="Permission is not switched on" message="Once it is switched on for your company, people ask here for time off inside a shift." actionLabel="Open leave" onAction={() => router.replace('/hr/leave-requests' as Href)} />
    );
  }
  return settings.isError ? <ErrorState message={getApiErrorMessage(settings.error, 'Could not load permission.')} onRetry={() => void settings.refetch()} /> : <DetailSkeleton />;
}
