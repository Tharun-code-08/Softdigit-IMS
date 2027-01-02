import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { registerPushToken } from '@/lib/notifications';

/** Whether the phone itself keeps notifications back; looked at again on coming back to the app. */
export function useBlockedByPhone(): boolean {
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    if (!Device.isDevice) return;
    let was = false;
    const look = () =>
      void Notifications.getPermissionsAsync()
        .then((permission) => {
          const now = permission.status !== 'granted';
          // Allowed just now, in the phone's settings: this phone is registered for pushes.
          if (was && !now) void registerPushToken();
          was = now;
          setBlocked(now);
        })
        .catch(() => undefined);
    look();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') look();
    });
    return () => subscription.remove();
  }, []);
  return blocked;
}
