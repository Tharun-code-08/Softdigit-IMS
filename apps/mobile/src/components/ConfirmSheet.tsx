import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Animated, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius, spacing, typography } from '@/theme';
import { haptics } from '@/lib/haptics';
import { lockShowing } from '@/lib/auth/app-lock-rules';
import { isLocked, useLockStore } from '@/store/lockStore';

/**
 * Branded confirmation sheet instead of the system dialog:
 *
 *   if (await confirmAction({ title: 'Post goods issue', message: '…', confirmLabel: 'Post' })) …
 *
 * `tone: 'danger'` colours the confirm button red for irreversible actions.
 */
export type ConfirmOptions = {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  icon?: keyof typeof Ionicons.glyphMap;
};

type Pending = ConfirmOptions & { resolve: (ok: boolean) => void };

let pending: Pending | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  // Nothing is asked under the app lock.
  if (isLocked()) return Promise.resolve(false);
  // A second request replaces (and declines) one still open.
  pending?.resolve(false);
  return new Promise((resolve) => {
    pending = { ...options, resolve };
    haptics.warning();
    emit();
  });
}

const DANGER = /delete|remove|cancel po|cancel order|sign out|log ?out|revoke|discard|post adjustments/i;
const ICONS: Array<[RegExp, keyof typeof Ionicons.glyphMap]> = [
  [/delete|remove/i, 'trash-outline'],
  [/sign out|log ?out|revoke/i, 'log-out-outline'],
  [/approve|confirm/i, 'checkmark-circle-outline'],
  [/reject|cancel/i, 'close-circle-outline'],
  [/post|fulfil|submit|send/i, 'paper-plane-outline'],
  [/link|barcode/i, 'barcode-outline'],
];

/**
 * Same arguments as Alert.alert(title, message, buttons) for a confirmation
 * (a Cancel button plus one action), shown as the branded sheet. Destructive
 * or irreversible actions get the red button.
 */
export function confirmAlert(
  title: string,
  message: string | undefined,
  buttons: Array<{ text?: string; style?: 'default' | 'cancel' | 'destructive'; onPress?: () => void }>,
): void {
  const cancel = buttons.find((b) => b.style === 'cancel');
  const action = buttons.find((b) => b !== cancel) ?? buttons[buttons.length - 1];
  const label = action?.text ?? 'Confirm';
  const danger = action?.style === 'destructive' || DANGER.test(label) || DANGER.test(title);
  const icon = ICONS.find(([re]) => re.test(label) || re.test(title))?.[1];
  void confirmAction({
    title,
    message,
    confirmLabel: label,
    cancelLabel: cancel?.text ?? 'Cancel',
    tone: danger ? 'danger' : 'primary',
    icon,
  }).then((ok) => (ok ? action?.onPress?.() : cancel?.onPress?.()));
}

function close(ok: boolean) {
  const current = pending;
  pending = null;
  emit();
  current?.resolve(ok);
}

// A question left open when the app locks is declined, so it is not still waiting afterwards.
useLockStore.subscribe((state) => {
  if (pending && lockShowing(state)) close(false);
});

export function ConfirmHost() {
  const request = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => pending,
  );
  const insets = useSafeAreaInsets();
  const slide = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (request) {
      slide.setValue(0);
      Animated.spring(slide, { toValue: 1, useNativeDriver: true, damping: 18, stiffness: 180 }).start();
    }
  }, [request, slide]);

  const danger = request?.tone === 'danger';
  return (
    <Modal visible={!!request} transparent animationType="fade" statusBarTranslucent onRequestClose={() => close(false)}>
      <Pressable style={styles.backdrop} onPress={() => close(false)} accessibilityLabel="Cancel" />
      {request ? (
        <Animated.View
          style={[
            styles.sheet,
            { paddingBottom: insets.bottom + spacing.lg },
            { transform: [{ translateY: slide.interpolate({ inputRange: [0, 1], outputRange: [320, 0] }) }] },
          ]}
          accessibilityViewIsModal
        >
          <View style={styles.handle} />
          <View style={[styles.iconCircle, danger && styles.iconCircleDanger]}>
            <Ionicons
              name={request.icon ?? (danger ? 'warning-outline' : 'help-circle-outline')}
              size={28}
              color={danger ? colors.danger : colors.primaryText}
            />
          </View>
          <Text style={styles.title} accessibilityRole="header">
            {request.title}
          </Text>
          {request.message ? <Text style={styles.message}>{request.message}</Text> : null}
          <Pressable
            onPress={() => close(true)}
            style={({ pressed }) => [styles.confirm, danger && styles.confirmDanger, pressed && styles.pressed]}
            accessibilityRole="button"
          >
            <Text style={styles.confirmText}>{request.confirmLabel ?? 'Confirm'}</Text>
          </Pressable>
          <Pressable
            onPress={() => close(false)}
            style={({ pressed }) => [styles.cancel, pressed && styles.cancelPressed]}
            accessibilityRole="button"
          >
            <Text style={styles.cancelText}>{request.cancelLabel ?? 'Cancel'}</Text>
          </Pressable>
        </Animated.View>
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: colors.overlay },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.card,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.sm,
    alignItems: 'center',
  },
  handle: { width: 40, height: 4, borderRadius: 2, backgroundColor: colors.border, marginBottom: spacing.lg },
  iconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  iconCircleDanger: { backgroundColor: colors.dangerLight },
  title: { fontSize: typography.size.xl, fontWeight: '700', color: colors.text, textAlign: 'center' },
  message: {
    fontSize: typography.size.base,
    lineHeight: 22,
    color: colors.muted,
    textAlign: 'center',
    marginTop: spacing.sm,
  },
  confirm: {
    alignSelf: 'stretch',
    minHeight: 52,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.xl,
  },
  confirmDanger: { backgroundColor: colors.dangerSolid },
  confirmText: { color: colors.onPrimary, fontSize: typography.size.md, fontWeight: '600' },
  cancel: {
    alignSelf: 'stretch',
    minHeight: 52,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.sm,
  },
  cancelPressed: { backgroundColor: colors.pressed },
  cancelText: { color: colors.text, fontSize: typography.size.md, fontWeight: '600' },
  pressed: { opacity: 0.88, transform: [{ scale: 0.99 }] },
});
