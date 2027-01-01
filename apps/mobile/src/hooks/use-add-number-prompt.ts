import { useEffect, useRef } from 'react';
import * as SecureStore from 'expo-secure-store';
import { router, type Href } from 'expo-router';
import { confirmAlert } from '@/components/ConfirmSheet';
import { getPhoneStatus } from '@/lib/session';
import { lockShowing } from '@/lib/auth/app-lock-rules';
import { useAuthStore } from '@/store/authStore';
import { useLockStore } from '@/store/lockStore';

const KEY_PREFIX = 'add_number_prompted_';

/**
 * Once per person on this phone (mobile roadmap P4): someone who signed in another way and has
 * no mobile number yet is offered to add one, so next time they can sign in with a code. Shown
 * only while the server can send text messages (it says so with canAdd); "Not now" is final.
 */
export function useAddNumberPrompt() {
  const userId = useAuthStore((s) => s.user?.id);
  const locked = useLockStore(lockShowing);
  const ready = useLockStore((s) => s.ready);
  const asked = useRef(false);

  useEffect(() => {
    if (!userId || !ready || locked || asked.current) return;
    asked.current = true;
    const key = `${KEY_PREFIX}${userId.replace(/[^A-Za-z0-9._-]/g, '')}`;
    void (async () => {
      try {
        if (await SecureStore.getItemAsync(key)) return;
        const status = await getPhoneStatus();
        if (status.phone || !status.canAdd) return;
        await SecureStore.setItemAsync(key, '1');
        confirmAlert(
          'Add your mobile number?',
          'Then you can sign in to this app with a code sent by text message, instead of your password.',
          [
            { text: 'Not now', style: 'cancel' },
            { text: 'Add number', onPress: () => router.push('/settings/phone' as Href) },
          ],
        );
      } catch {
        // Offline or an older server: try again next launch.
        asked.current = false;
      }
    })();
  }, [userId, ready, locked]);
}
