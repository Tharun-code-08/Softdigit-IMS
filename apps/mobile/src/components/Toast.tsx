import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { isDark } from '@/theme';
import { haptics } from '@/lib/haptics';

/**
 * Short, non-blocking confirmations ("GI-00004 posted") instead of an OK
 * dialog. Call showToast() from anywhere; <ToastHost /> renders it.
 */
export type ToastTone = 'success' | 'info' | 'error';
type ToastState = { id: number; message: string; tone: ToastTone } | null;

let current: ToastState = null;
let nextId = 1;
let hideTimer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function showToast(message: string, tone: ToastTone = 'success', durationMs = 2600): void {
  if (hideTimer) clearTimeout(hideTimer);
  current = { id: nextId++, message, tone };
  if (tone === 'success') haptics.success();
  else if (tone === 'error') haptics.error();
  emit();
  hideTimer = setTimeout(() => {
    current = null;
    emit();
  }, durationMs);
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
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(anim, { toValue: toast ? 1 : 0, duration: 180, useNativeDriver: true }).start();
  }, [toast, anim]);

  if (!toast) return null;
  return (
    <View pointerEvents="none" style={[styles.wrap, { bottom: insets.bottom + 72 }]}>
      <Animated.View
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
          color={toast.tone === 'error' ? '#fecaca' : toast.tone === 'success' ? '#86efac' : '#bfdbfe'}
        />
        <Text style={styles.text}>{toast.message}</Text>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 16, right: 16, alignItems: 'center' },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    maxWidth: 520,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 12,
    // Dark surface in both themes, lifted a little in dark mode so it stands off the page.
    backgroundColor: isDark ? '#2B3452' : '#0F172A',
    borderWidth: isDark ? 1 : 0,
    borderColor: '#3A4466',
    elevation: 6,
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
  },
  error: { backgroundColor: '#7f1d1d' },
  text: { flexShrink: 1, color: '#fff', fontSize: 15, fontWeight: '500' },
});
