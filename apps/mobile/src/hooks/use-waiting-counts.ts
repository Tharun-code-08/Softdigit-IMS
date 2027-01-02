import { useQuery } from '@tanstack/react-query';
import { useInFront } from '@/hooks/use-in-front';
import { waitingKeys } from '@/lib/query-keys';
import { countsHere } from '@/lib/send-counts';
import { useAuthStore } from '@/store/authStore';

/** The stock counts of which this phone holds numbers, or something to say, in the company now open. Whatever keeps them tells when something has changed (lib/send-counts). */
export function useWaitingCounts() {
  const userId = useAuthStore((s) => s.user?.id);
  const companyId = useAuthStore((s) => s.user?.companyId);
  const queryKey = waitingKeys.counts(userId, companyId);
  return useQuery({
    queryKey,
    queryFn: countsHere,
    enabled: !!userId,
    subscribed: useInFront(queryKey),
    // It is read from the phone, and never from the server.
    networkMode: 'always',
  });
}
