import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import { registerDevice } from '@/lib/device-info';

export async function setupNotifications(): Promise<void> {
  // Handle notifications when app is in foreground
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
    }),
  });
}

export async function requestNotificationPermissions(): Promise<boolean> {
  if (!Device.isDevice) {
    console.log('Notifications not available on simulator');
    return false;
  }

  try {
    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;

    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }

    return finalStatus === 'granted';
  } catch (err) {
    console.error('Failed to request notification permissions:', err);
    return false;
  }
}

export async function getPushToken(): Promise<string | null> {
  try {
    if (!Device.isDevice) {
      console.log('Push tokens not available on simulator');
      return null;
    }

    const token = await Notifications.getExpoPushTokenAsync();
    return token.data;
  } catch (err) {
    console.error('Failed to get push token:', err);
    return null;
  }
}

export async function registerPushToken(): Promise<void> {
  // The phone and its app version first: the permission question below may wait, or be refused.
  await registerDevice();
  try {
    if (!Device.isDevice) return;
    const permissionGranted = await requestNotificationPermissions();
    if (!permissionGranted) return;

    const token = await getPushToken();
    if (!token) return; // Expo Go / simulator — push unavailable, skip silently.

    // Adds the push token to the registration (POST /devices/register).
    await registerDevice(token);
  } catch {
    // Non-critical — ignore silently.
  }
}

const handledTaps = new Set<string>();

/**
 * Foreground arrivals and taps are reported separately: a notification that
 * arrives in the foreground and is then tapped fires both listeners; only taps navigate.
 */
export function subscribeToNotifications(handlers: {
  onReceive: (notification: Notifications.Notification) => void;
  onOpen: (notification: Notifications.Notification) => void;
}): () => void {
  // Each tap once: on a cold start Expo may report the same tap to both paths below.
  const open = (notification: Notifications.Notification) => {
    const id = notification.request.identifier;
    if (id && handledTaps.has(id)) return;
    if (id) handledTaps.add(id);
    handlers.onOpen(notification);
  };
  const responseSubscription = Notifications.addNotificationResponseReceivedListener((response) => {
    open(response.notification);
  });
  const foregroundSubscription = Notifications.addNotificationReceivedListener((notification) => {
    handlers.onReceive(notification);
  });
  // A push tapped while the app was closed: handled once, after sign-in has restored the session.
  void Notifications.getLastNotificationResponseAsync()
    .then((response) => {
      if (response) open(response.notification);
    })
    .catch(() => undefined);

  return () => {
    responseSubscription.remove();
    foregroundSubscription.remove();
  };
}
