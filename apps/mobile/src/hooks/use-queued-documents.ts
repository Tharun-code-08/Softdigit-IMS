import { useQuery } from '@tanstack/react-query';
import { useInFront } from '@/hooks/use-in-front';
import { waitingKeys } from '@/lib/query-keys';
import { queuedDocuments } from '@/lib/warehouse-queue';
import { useAuthStore } from '@/store/authStore';

/** The receipts and issues kept on this phone for the company now open. The queue itself tells when something in it has changed (lib/warehouse-queue). */
export function useQueuedDocuments() {
  const userId = useAuthStore((s) => s.user?.id);
  const companyId = useAuthStore((s) => s.user?.companyId);
  const queryKey = waitingKeys.documents(userId, companyId);
  return useQuery({
    queryKey,
    queryFn: queuedDocuments,
    enabled: !!userId,
    subscribed: useInFront(queryKey),
    // It is read from the phone, and never from the server.
    networkMode: 'always',
  });
}
