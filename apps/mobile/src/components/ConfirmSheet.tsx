import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Animated, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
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

/** One of the buttons of a question. `isDanger`: it is red, as something is lost with it. */
export type ActionChoice<T extends string> = { value: T; label: string; isDanger?: boolean };
export type ChooseOptions<T extends string> = {
  title: string;
  message?: string;
  icon?: keyof typeof Ionicons.glyphMap;
  /** From the top down. The first is the main one. */
  choices: readonly ActionChoice<T>[];
};

type Pending = ChooseOptions<string> & { resolve: (chosen: string | null) => void };

let pending: Pending | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/**
 * The same sheet for a question with more than two answers:
 *
 *   const chosen = await chooseAction({ title: 'Keep what you typed?', choices: [{ value: 'keep', label: 'Keep as a draft' }, …] });
 *
 * Answers null when the person goes back, taps beside it, or the app locks: nothing is to happen then.
 */
export function chooseAction<T extends string>(options: ChooseOptions<T>): Promise<T | null> {
  // Nothing is asked under the app lock.
  if (isLocked()) return Promise.resolve(null);
  // A second request replaces (and declines) one still open.
  pending?.resolve(null);
  return new Promise<T | null>((resolve) => {
    pending = { ...options, resolve: (chosen) => resolve(chosen as T | null) };
    haptics.warning();
    emit();
  });
}

export async function confirmAction({ title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', tone, icon }: ConfirmOptions): Promise<boolean> {
  const chosen = await chooseAction({ title, message, icon, choices: [{ value: 'yes', label: confirmLabel, isDanger: tone === 'danger' }, { value: 'no', label: cancelLabel }] });
  return chosen === 'yes';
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

function close(chosen: string | null) {
  const current = pending;
  pending = null;
  emit();
  current?.resolve(chosen);
}

// A question left open when the app locks is declined, so it is not still waiting afterwards.
useLockStore.subscribe((state) => {
  if (pending && lockShowing(state)) close(null);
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

  const danger = request?.choices[0]?.isDanger === true;
  return (
    <Modal visible={!!request} transparent animationType="fade" statusBarTranslucent onRequestClose={() => close(null)}>
      <Pressable style={styles.backdrop} onPress={() => close(null)} accessibilityRole="button" accessibilityLabel="Cancel" />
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
          {/* With large text the words scroll, so that every button stays on the screen. */}
          <ScrollView style={styles.words} contentContainerStyle={styles.wordsContent}>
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
          </ScrollView>
          <View style={styles.choices}>
            {request.choices.map(({ value, label, isDanger }, index) =>
              index === 0 ? (
                <Pressable
                  key={value}
                  onPress={() => close(value)}
                  style={({ pressed }) => [styles.confirm, danger && styles.confirmDanger, pressed && styles.pressed]}
                  accessibilityRole="button"
                >
                  <Text style={styles.confirmText}>{label}</Text>
                </Pressable>
              ) : (
                <Pressable
                  key={value}
                  onPress={() => close(value)}
                  style={({ pressed }) => [styles.cancel, pressed && styles.cancelPressed]}
                  accessibilityRole="button"
                >
                  <Text style={[styles.cancelText, isDanger && styles.dangerText]}>{label}</Text>
                </Pressable>
              ),
            )}
          </View>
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
    maxHeight: '90%',
    backgroundColor: colors.card,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.sm,
    alignItems: 'center',
  },
  words: { alignSelf: 'stretch', flexGrow: 0, flexShrink: 1 },
  wordsContent: { alignItems: 'center' },
  choices: { alignSelf: 'stretch', gap: spacing.sm, marginTop: spacing.xl },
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
    minHeight: 52,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmDanger: { backgroundColor: colors.dangerSolid },
  confirmText: { color: colors.onPrimary, fontSize: typography.size.md, fontWeight: '600', textAlign: 'center' },
  cancel: {
    minHeight: 52,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelPressed: { backgroundColor: colors.pressed },
  cancelText: { color: colors.text, fontSize: typography.size.md, fontWeight: '600', textAlign: 'center' },
  dangerText: { color: colors.danger },
  pressed: { opacity: 0.88, transform: [{ scale: 0.99 }] },
});
