import { Alert, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { registerDevice } from '@/lib/device-info';
import { reportError } from '@/lib/error-reporting';
import { worksOnlyForHr } from '@/lib/hr/who';
import { isQuiet, pushReason, shouldExplainPush } from '@/lib/notification-rules';
import { chatInFront } from '@/lib/open-ask-ai';
import { useAuthStore } from '@/store/authStore';

/** The Android channel pushes arrive on (app.config.ts names the same one). */
const CHANNEL = 'default';
/** When this person last answered "Not now". */
const DECLINED_KEY = 'push_ask_declined_at';

/** Why notifications are wanted, said once before the phone's own question. */
const ASK = {
  title: 'Notifications',
  allow: 'Continue',
  later: 'Not now',
};

export async function setupNotifications(): Promise<void> {
  // What comes while the app is in front. Nobody is called to the chat that they are looking at.
  Notifications.setNotificationHandler({
    handleNotification: async ({ request }) => {
      const isHeard = !isQuiet(request.content.data as Record<string, unknown>, chatInFront());
      return { shouldShowBanner: isHeard, shouldShowList: isHeard, shouldPlaySound: isHeard, shouldSetBadge: isHeard };
    },
  });
  // Android shows its permission question, and the notifications, only once a channel exists.
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(CHANNEL, { name: 'Notifications', importance: Notifications.AndroidImportance.HIGH }).catch(() => undefined);
  }
}

const explain = () =>
  new Promise<boolean>((resolve) => {
    Alert.alert(
      ASK.title,
      pushReason(worksOnlyForHr(useAuthStore.getState().user)),
      [
        { text: ASK.later, style: 'cancel', onPress: () => resolve(false) },
        { text: ASK.allow, onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });

export async function requestNotificationPermissions(): Promise<boolean> {
  if (!Device.isDevice) return false;

  try {
    const current = await Notifications.getPermissionsAsync();
    if (current.status === 'granted') return true;

    const declined = await AsyncStorage.getItem(DECLINED_KEY).catch(() => null);
    const permission = { granted: false, canAskAgain: current.canAskAgain !== false };
    if (!shouldExplainPush(permission, declined === null ? null : Number(declined), Date.now())) return false;
    if (!(await explain())) {
      await AsyncStorage.setItem(DECLINED_KEY, String(Date.now())).catch(() => undefined);
      return false;
    }
    const { status } = await Notifications.requestPermissionsAsync();
    return status === 'granted';
  } catch (error) {
    reportError(new Error('Could not ask for the notification permission'), { context: { name: error instanceof Error ? error.name : 'unknown' } });
    return false;
  }
}

export async function getPushToken(): Promise<string | null> {
  try {
    if (!Device.isDevice) return null;

    const token = await Notifications.getExpoPushTokenAsync();
    return token.data;
  } catch (error) {
    // A build that cannot get a token gets no pushes: said to the crash tool, with no token or account in it.
    const code = (error as { code?: unknown } | null)?.code;
    reportError(new Error('Could not get a push token'), { context: { code: typeof code === 'string' ? code : 'unknown' } });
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
    // Not kept for the next start of the app: a tap opens its record once.
    try {
      Notifications.clearLastNotificationResponse();
    } catch {
      // Not on this platform.
    }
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
