import { useQuery } from '@tanstack/react-query';
import { useInFront } from '@/hooks/use-in-front';
import type { Paper } from '@/lib/paper-box';
import { waitingKeys } from '@/lib/query-keys';
import { papersHere } from '@/lib/send-papers';
import { useAuthStore } from '@/store/authStore';

const NONE: Paper[] = [];

/** The papers for Ask AI that are on this phone, of whoever is signed in, in the company that is open. The box itself tells when something in it has changed (lib/send-papers). */
export function usePapers(): Paper[] {
  const userId = useAuthStore((s) => s.user?.id);
  const companyId = useAuthStore((s) => s.user?.companyId);
  const queryKey = waitingKeys.papers(userId, companyId);
  const { data } = useQuery({
    queryKey,
    queryFn: papersHere,
    enabled: !!userId,
    subscribed: useInFront(queryKey),
    staleTime: 0,
    // It is read from the phone, and never from the server.
    networkMode: 'always',
  });
  return data ?? NONE;
}
