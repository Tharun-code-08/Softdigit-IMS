import { type ReactNode, useEffect } from 'react';
import { AppState, Keyboard, Modal, Platform, StyleSheet, View } from 'react-native';
import { LockScreen } from '@/components/LockScreen';
import { SignOutHost } from '@/components/SignOutSheet';
import { deviceCanLock, setPreviewHidden } from '@/lib/auth/app-lock';
import { lockActive, previewShouldHide, shouldLockOnReturn } from '@/lib/auth/app-lock-rules';
import { useAuthStore } from '@/store/authStore';
import { useLockStore } from '@/store/lockStore';

/** A clock that only runs forward, to read beside the phone's clock, which can be changed by hand. */
const running = (): number | null => (globalThis as { performance?: { now(): number } }).performance?.now() ?? null;

/** Locks when the time away calls for it, going by what the phone can lock with now. */
function lockIfDue(since: { at: number | null; ran: number | null }, now: number, ran: number | null): void {
  const current = useLockStore.getState();
  const due = shouldLockOnReturn({
    backgroundedAt: since.at,
    now,
    ranFrom: since.ran,
    ranTo: ran,
    lockAfterMinutes: current.settings.lockAfterMinutes,
    active: lockActive(current.settings, current.canLock),
  });
  if (due && useAuthStore.getState().accessToken) current.lock();
}

/**
 * The app lock (mobile roadmap P2) around every signed-in screen. The first lock after a launch
 * replaces the screens, so nothing loads behind it; later locks cover the screens and keep where
 * the person was.
 */
export function AppLockGate({ children }: { children: ReactNode }) {
  const signedIn = useAuthStore((s) => Boolean(s.accessToken));
  const ready = useLockStore((s) => s.ready);
  const locked = useLockStore((s) => s.locked);
  const firstUnlockDone = useLockStore((s) => s.firstUnlockDone);
  const active = useLockStore((s) => lockActive(s.settings, s.canLock));

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      const store = useLockStore.getState();
      if (state === 'background') {
        store.setBackgroundedAt(Date.now(), running());
        return;
      }
      if (state !== 'active') return;
      const since = { at: store.backgroundedAt, ran: store.backgroundedRan };
      const now = Date.now();
      const ran = running();
      // Decided at once, so that nothing waiting for the app runs before the lock is in place.
      lockIfDue(since, now, ran);
      store.setBackgroundedAt(null);
      // The screen lock may have been removed or added while away.
      void deviceCanLock().then((canLock) => {
        const current = useLockStore.getState();
        if (canLock === current.canLock) return;
        current.setCanLock(canLock);
        lockIfDue(since, now, ran);
      });
    });
    return () => subscription.remove();
  }, []);

  const hidePreview = previewShouldHide({ signedIn, ready, active });
  useEffect(() => {
    void setPreviewHidden(hidePreview);
  }, [hidePreview]);

  const showLock = signedIn && ready && active && locked;
  useEffect(() => {
    if (showLock) Keyboard.dismiss();
  }, [showLock]);

  if (showLock && !firstUnlockDone) return <LockScreen />;
  return (
    <>
      {/* While locked, screen readers must not reach the screens underneath (Android ignores
          accessibilityViewIsModal on the lock screen, so the screens are hidden here). */}
      <View
        style={styles.fill}
        collapsable={false}
        importantForAccessibility={showLock ? 'no-hide-descendants' : 'auto'}
        accessibilityElementsHidden={showLock}
      >
        {children}
      </View>
      <SignOutHost />
      {showLock ? (
        Platform.OS === 'android' ? (
          // A window of its own, opened after whatever was open, so it lies over sheets, pickers and
          // system dialogs too.
          <Modal visible animationType="none" statusBarTranslucent navigationBarTranslucent onRequestClose={() => undefined}>
            <LockScreen />
          </Modal>
        ) : (
          <View style={StyleSheet.absoluteFill}>
            <LockScreen />
          </View>
        )
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
