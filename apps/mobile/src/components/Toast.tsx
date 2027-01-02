import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { besideRound, MESSAGE_BOTTOM } from '@/lib/bottom-room';
import { haptics } from '@/lib/haptics';
import { messageTime } from '@/lib/message-time';
import { useRoundButtonStore } from '@/store/roundButtonStore';
import { colors, radius, shadows, spacing, typography } from '@/theme';

/**
 * Short, non-blocking confirmations ("GI-00004 posted") instead of an OK
 * dialog. Call showToast() from anywhere; <ToastHost /> renders it.
 */
export type ToastTone = 'success' | 'info' | 'error';
/** One thing to do about it, such as "Undo". The message goes with the tap. */
export type ToastAction = { label: string; onPress: () => void };
type ToastState = { id: number; message: string; tone: ToastTone; action?: ToastAction } | null;

let current: ToastState = null;
let nextId = 1;
let hideTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function show(toast: Omit<NonNullable<ToastState>, 'id'>, durationMs: number): number {
  const { tone } = toast;
  if (hideTimer) clearTimeout(hideTimer);
  const id = nextId++;
  current = { id, ...toast };
  if (tone === 'success') haptics.success();
  else if (tone === 'error') haptics.error();
  emit();
  hideTimer = setTimeout(() => hideToast(id), durationMs);
  return id;
}

/** `leastMs`: it stays at least so long, and a long message longer. */
export function showToast(message: string, tone: ToastTone = 'success', leastMs?: number): void {
  show({ message, tone }, messageTime(message, leastMs));
}

/** Long enough to read it and to reach the button. */
const ACTION_MS = 6000;
/** A message with a button, which a page offers with hooks/use-undo. Answers its number, for `hideToast`. */
export const showToastAction = (message: string, action: ToastAction): number => show({ message, tone: 'info', action }, messageTime(message, ACTION_MS));

/** Takes this message away. One that came after it stays. */
export function hideToast(id: number): void {
  if (current?.id !== id) return;
  current = null;
  emit();
}

const ICONS: Record<ToastTone, keyof typeof Ionicons.glyphMap> = {
  success: 'checkmark-circle',
  info: 'information-circle',
  error: 'alert-circle',
};

export function ToastHost() {
  const toast = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
  const insets = useSafeAreaInsets();
  const right = besideRound(useRoundButtonStore());
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(anim, { toValue: toast ? 1 : 0, duration: 180, useNativeDriver: true }).start();
  }, [toast, anim]);

  if (!toast) return null;
  return (
    // Only its button takes a tap: what lies under the message can still be pressed.
    <View pointerEvents="box-none" style={[styles.wrap, { bottom: insets.bottom + MESSAGE_BOTTOM }, right !== null && { right }]}>
      <Animated.View
        pointerEvents={toast.action ? 'box-none' : 'none'}
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        style={[
          styles.toast,
          toast.tone === 'error' && styles.error,
          { opacity: anim, transform: [{ translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) }] },
        ]}
      >
        <Ionicons
          name={ICONS[toast.tone]}
          size={20}
          color={toast.tone === 'error' ? colors.messageError : toast.tone === 'success' ? colors.messageSuccess : colors.messageInfo}
        />
        <Text style={styles.text}>{toast.message}</Text>
        {toast.action ? <ActionButton id={toast.id} action={toast.action} /> : null}
      </Animated.View>
    </View>
  );
}

function ActionButton({ id, action: { label, onPress } }: { id: number; action: ToastAction }) {
  return (
    <Pressable
      onPress={() => {
        hideToast(id);
        onPress();
      }}
      hitSlop={8}
      style={({ pressed }) => [styles.action, pressed && styles.actionPressed]}
      accessibilityRole="button"
    >
      <Text style={styles.actionText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 16, right: 16, alignItems: 'center' },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    maxWidth: 520,
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.messageBg,
    ...shadows.lg,
  },
  error: { backgroundColor: colors.messageErrorBg },
  text: { flexShrink: 1, color: colors.onPrimary, fontSize: typography.size.md, fontWeight: '500' },
  action: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.sm, marginVertical: -spacing.sm, borderRadius: radius.md },
  actionPressed: { opacity: 0.6 },
  actionText: { color: colors.messageInfo, fontSize: typography.size.md, fontWeight: '700' },
});
