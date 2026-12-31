import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '@/store/authStore';
import { isUnsent } from '@/lib/offline-queue';
import { queuedDocuments } from '@/lib/warehouse-queue';

/** The receipts and issues kept on this phone for the company now open. */
export function useQueuedDocuments() {
  const userId = useAuthStore((s) => s.user?.id);
  const companyId = useAuthStore((s) => s.user?.companyId);
  return useQuery({
    queryKey: ['warehouse-sync', userId, companyId],
    queryFn: queuedDocuments,
    enabled: !!userId,
    // It is read from the phone, so it is asked often and never from the server.
    refetchInterval: 2000,
    networkMode: 'always',
  });
}

/** How many of them have not reached the server yet. */
export function useUnsentCount(): number {
  return (useQueuedDocuments().data?.rows ?? []).filter(isUnsent).length;
}
