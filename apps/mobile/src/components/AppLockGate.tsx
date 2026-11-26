import { type ReactNode, useEffect } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { LockScreen } from '@/components/LockScreen';
import { deviceCanLock, setPreviewHidden } from '@/lib/auth/app-lock';
import { lockActive, previewShouldHide, shouldLockOnReturn } from '@/lib/auth/app-lock-rules';
import { useAuthStore } from '@/store/authStore';
import { useLockStore } from '@/store/lockStore';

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
        store.setBackgroundedAt(Date.now());
        return;
      }
      if (state !== 'active') return;
      // The screen lock may have been removed or added while away.
      void deviceCanLock().then((canLock) => {
        const current = useLockStore.getState();
        if (canLock !== current.canLock) current.setCanLock(canLock);
        const due = shouldLockOnReturn({
          backgroundedAt: current.backgroundedAt,
          now: Date.now(),
          lockAfterMinutes: current.settings.lockAfterMinutes,
          active: lockActive(current.settings, canLock),
        });
        if (due && useAuthStore.getState().accessToken) current.lock();
        current.setBackgroundedAt(null);
      });
    });
    return () => subscription.remove();
  }, []);

  const hidePreview = previewShouldHide({ signedIn, ready, active });
  useEffect(() => {
    void setPreviewHidden(hidePreview);
  }, [hidePreview]);

  const showLock = signedIn && ready && active && locked;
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
      {showLock ? (
        <View style={StyleSheet.absoluteFill}>
          <LockScreen />
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
