import * as Haptics from 'expo-haptics';

/**
 * Light haptic feedback. Never throws: devices without a vibration motor, or
 * with haptics turned off, just do nothing.
 */
export const haptics = {
  /** A selection or tap that changes something on screen. */
  tap: () => void Haptics.selectionAsync().catch(() => undefined),
  /** A completed action (saved, posted, approved). */
  success: () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined),
  /** Something needs attention before continuing. */
  warning: () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined),
  /** An action failed. */
  error: () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined),
};
