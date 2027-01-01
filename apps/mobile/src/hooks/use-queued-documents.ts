import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '@/store/authStore';
import { isUnsent } from '@/lib/offline-queue';
import { queuedDocuments, queuedKeys } from '@/lib/warehouse-queue';

/** The receipts and issues kept on this phone for the company now open. The queue itself tells when something in it has changed (lib/warehouse-queue). */
export function useQueuedDocuments() {
  const userId = useAuthStore((s) => s.user?.id);
  const companyId = useAuthStore((s) => s.user?.companyId);
  return useQuery({
    queryKey: queuedKeys.of(userId, companyId),
    queryFn: queuedDocuments,
    enabled: !!userId,
    // It is read from the phone, and never from the server.
    networkMode: 'always',
  });
}

/** How many of them have not reached the server yet. */
export function useUnsentCount(): number {
  return (useQueuedDocuments().data?.rows ?? []).filter(isUnsent).length;
}
