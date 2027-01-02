import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { router, useNavigationContainerRef, type Href } from 'expo-router';
import { showToast } from '@/components/Toast';
import { SHARE_WORDS } from '@/lib/assistant-words';
import { lockShowing } from '@/lib/auth/app-lock-rules';
import { needsSetup } from '@/lib/auth/start-route';
import { keptToHrApp, worksOnlyForHr } from '@/lib/hr/who';
import { openAskAi } from '@/lib/open-ask-ai';
import { dropShare, sharedNow } from '@/lib/share-in';
import { shareStep } from '@/lib/shared-files';
import { isPageOpen, type ShortcutPage } from '@/lib/system-path';
import { useAccessStore } from '@/store/accessStore';
import { useArrivalStore } from '@/store/arrivalStore';
import { useAuthStore } from '@/store/authStore';
import { useLockStore } from '@/store/lockStore';

const SHARE_PAGE = '/share-in' as Href;
const READING_MS = 5000;

/** There is one till, as there is one cart: a second page for it would still hold what the first one has sold. Forms over it ask before they close. */
function openShortcut(page: ShortcutPage, isTillOpen: boolean): void {
  if (page === '/assistant') openAskAi();
  else if (page === '/pos' && isTillOpen) router.dismissTo(page as Href);
  else router.push(page as Href);
}

/**
 * What comes to the app from outside and is not for everybody: pictures that another app shares with it, and the shortcuts of its icon. Both wait for
 * the app lock. What was shared also waits until somebody is in, with the set-up done and nothing such as an invitation in front; a shortcut is
 * forgotten then. It stands beside the pages, as somebody who is not signed in gets to none of them.
 *
 * What was shared belongs to whoever was signed in as it came, and goes with them. Before a sign-in it is only remembered, and nothing of it is copied;
 * whoever signs in then is asked whether it is theirs before it is shown (app/(app)/share-in).
 */
export function ArrivalGuard() {
  const looks = useArrivalStore((s) => s.looks);
  const page = useArrivalStore((s) => s.page);
  const isIn = useArrivalStore((s) => s.isIn);
  const isSignedIn = useAuthStore((s) => Boolean(s.accessToken));
  const isUnconfirmed = useAuthStore((s) => s.isUnconfirmed);
  const user = useAuthStore((s) => s.user);
  const staffCompanyId = useAccessStore((s) => s.staffCompanyId);
  const isLocked = useLockStore(lockShowing);
  const navigation = useNavigationContainerRef();
  const userId = user?.id ?? null;
  const isNew = needsSetup(user);
  const isForHr = worksOnlyForHr(user) || keptToHrApp(user, staffCompanyId);

  const lastUser = useRef(userId);
  /** What came while nobody was signed in. */
  const held = useRef<{ id: string; since: number } | null>(null);

  useEffect(() => {
    const { lookAgain } = useArrivalStore.getState();
    // Copies can be left from before. Something shared can also be what has started the app.
    if (sharedNow() === null) dropShare();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') lookAgain();
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    const { askFor, setBefore, setOpenedFor } = useArrivalStore.getState();
    if (lastUser.current !== null && lastUser.current !== userId) {
      dropShare();
      setOpenedFor(null);
      askFor(null);
    }
    lastUser.current = userId;

    const id = sharedNow();
    if (id === null) {
      held.current = null;
      setOpenedFor(null);
      return;
    }
    const { openedFor, isShareOpen } = useArrivalStore.getState();
    if (openedFor === id) return;
    if (held.current?.id !== id) {
      held.current = isSignedIn ? null : { id, since: Date.now() };
      if (!isSignedIn) {
        setBefore(id);
        showToast(SHARE_WORDS.signIn, 'info', READING_MS);
      }
    }
    const step = shareStep({ isSignedIn, isUnconfirmed, needsSetup: isNew, isForHr, isIn, isLocked, heldMs: held.current ? Date.now() - held.current.since : 0 });
    if (step === 'hold' || step === 'wait') return;
    if (step === 'open') {
      // The app lock is decided as the app comes to the front, and that looks here again.
      if (AppState.currentState === 'background') return;
      setOpenedFor(id);
      held.current = null;
      if (isShareOpen) router.dismissTo(SHARE_PAGE);
      else router.push(SHARE_PAGE);
      return;
    }
    dropShare();
    held.current = null;
    showToast(SHARE_WORDS[step], 'info', READING_MS);
  }, [looks, userId, isSignedIn, isUnconfirmed, isNew, isForHr, isIn, isLocked]);

  useEffect(() => {
    if (page === null || (isSignedIn && isLocked) || AppState.currentState === 'background') return;
    useArrivalStore.getState().askFor(null);
    if (isSignedIn && isIn) openShortcut(page, isPageOpen(navigation.current?.getRootState(), 'pos'));
  }, [looks, page, isSignedIn, isIn, isLocked, navigation]);

  return null;
}
