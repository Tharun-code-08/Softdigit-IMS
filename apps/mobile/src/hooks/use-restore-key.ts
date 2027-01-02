import { useEffect } from 'react';
import { showToast } from '@/components/Toast';
import { useServerCan } from '@/hooks/use-server-can';
import { whenUnlocked } from '@/lib/auth/lock-wait';
import { keepRestoreKey } from '@/lib/auth/restore-key';
import { mayHaveKey, RESTORE_SIGN_IN, welcomeBack } from '@/lib/auth/restore-rules';
import { useIsOnline } from '@/lib/network';
import { useAuthStore } from '@/store/authStore';
import { useRestoreStore } from '@/store/restoreStore';

const WELCOME_MS = 5_000;

/** Makes the key with which this sign-in comes back on the next phone, and welcomes somebody who has come back by theirs. */
export function useRestoreKey(): void {
  const user = useAuthStore((s) => s.user);
  const isOffered = useServerCan(RESTORE_SIGN_IN);
  const isOnline = useIsOnline();
  const isDue = isOffered && isOnline && mayHaveKey(user);
  const userId = user?.id;
  const name = user?.name ?? '';
  useEffect(() => {
    if (!userId || !isDue) return;
    void whenUnlocked().then((isOpen) => (isOpen ? keepRestoreKey() : undefined));
  }, [userId, isDue]);

  const hasComeBack = useRestoreStore((s) => s.cameBack !== null && s.cameBack === userId);
  useEffect(() => {
    if (!hasComeBack) return;
    void whenUnlocked().then((isOpen) => {
      const { cameBack, setCameBack } = useRestoreStore.getState();
      // Drawn twice, it is said once.
      if (!isOpen || cameBack === null) return;
      setCameBack(null);
      showToast(welcomeBack(name), 'info', WELCOME_MS);
    });
  }, [hasComeBack, name]);
}
