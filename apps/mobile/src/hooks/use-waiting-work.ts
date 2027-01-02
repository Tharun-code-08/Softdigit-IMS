import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { router, usePathname, type Href } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { showToastAction } from '@/components/Toast';
import { useInFront } from '@/hooks/use-in-front';
import { whenUnlocked } from '@/lib/auth/lock-wait';
import { onReconnect } from '@/lib/network';
import { waitingKeys } from '@/lib/query-keys';
import { onRefusal } from '@/lib/waiting-news';
import { NOT_SENT_PAGE, type WaitingWork } from '@/lib/waiting-rules';
import { readWaiting, sendAllThatWaits } from '@/lib/waiting-work';
import { useAuthStore } from '@/store/authStore';

/** What waits on this phone for whoever is signed in, for the pages that say so. Each kind has it read again when something in it has changed. */
export function useWaitingWork(): WaitingWork | undefined {
  const userId = useAuthStore((s) => s.user?.id);
  const companyId = useAuthStore((s) => s.user?.companyId);
  const queryKey = waitingKeys.work(userId, companyId);
  return useQuery({
    queryKey,
    queryFn: () => readWaiting(userId ?? '', companyId),
    enabled: !!userId,
    subscribed: useInFront(queryKey),
    // It is read from the phone, and never from the server.
    networkMode: 'always',
  }).data;
}

/** How often it is tried again while the app stays in front. With nothing waiting the server is not asked. */
const RETRY_MS = 60_000;

/** Sends all that waits: now, after a change of person or company, when the signal is back, when the app comes to the front, and from time to time while it stays there. */
export function useSendWaiting(): void {
  const userId = useAuthStore((s) => s.user?.id);
  const companyId = useAuthStore((s) => s.user?.companyId);
  useEffect(() => {
    const send = () => void sendAllThatWaits().catch(() => undefined);
    send();
    const stopListening = onReconnect(send);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') send();
    });
    const retry = setInterval(() => {
      if (AppState.currentState === 'active') send();
    }, RETRY_MS);
    return () => {
      stopListening();
      subscription.remove();
      clearInterval(retry);
    };
  }, [userId, companyId]);
}

/** Says when something that waited was refused, with the way to where it says why. Whoever looks at that page sees it there. */
export function useRefusalNews(): void {
  const isShown = useRef(false);
  isShown.current = usePathname() === NOT_SENT_PAGE;
  useEffect(
    () =>
      onRefusal((words) => {
        // Messages lie over the app lock, and this one opens a page.
        void whenUnlocked().then((isOpen) => {
          if (isOpen && !isShown.current) showToastAction(words, { label: 'Look', onPress: () => router.push(NOT_SENT_PAGE as Href) });
        });
      }),
    [],
  );
}
