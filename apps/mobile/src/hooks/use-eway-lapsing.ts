import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { lapsing as lapsingContract } from '@/contracts/eway-bill';
import { useActionContext } from '@/hooks/use-actions';
import { ewayKeys, useEwayShop } from '@/hooks/use-eway-bills';
import { useInFront } from '@/hooks/use-in-front';
import { answerOf } from '@/lib/answer-check';
import { QUERY_STALE_TIME } from '@/lib/constants';
import { lapsingRoute, lapsingText, toLapsing } from '@/lib/eway-lapsing';
import { shopKey } from '@/lib/working-shop';
import { useAuthStore } from '@/store/authStore';
import { choiceOf, useWorkingShopStore } from '@/store/workingShopStore';

/**
 * The line of the Home of Inventory about e-way bills that end soon or are over, with the page that it opens. Null: there are none, or this person has no page for them.
 * Undefined: nobody can say. They are those of every shop that the person may see. Without a timer: it is read again when the Home comes back to the front, and after a change of an e-way bill.
 */
export function useEwayLapsing(): { text: string; route: string } | null | undefined {
  const isOffered = useActionContext().sees('eway-bills');
  const user = useAuthStore((state) => state.user);
  const choice = useWorkingShopStore((state) => choiceOf(state, user));
  const listShop = useEwayShop();
  // A shop can have them switched off, so the answer hangs on the one of the request. Below the lists, which a change of one has read again.
  const queryKey = [...ewayKeys.lists(), 'lapsing', shopKey(user, choice)];
  const { data, isError } = useQuery({
    queryKey,
    queryFn: async () => toLapsing(answerOf(lapsingContract, (await api.get('/compliance/summary')).data)),
    enabled: isOffered,
    staleTime: QUERY_STALE_TIME.dashboard,
    retry: false,
    subscribed: useInFront(queryKey),
  });
  if (!isOffered) return null;
  const text = data ? lapsingText(data) : null;
  if (data && text) return { text, route: lapsingRoute(data, listShop?.id ?? null) };
  return data && !isError ? null : undefined;
}
