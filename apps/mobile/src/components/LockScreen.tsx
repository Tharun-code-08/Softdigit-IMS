import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Button, Muted, Title, colors } from '@/components/ui';
import { AppLogo } from '@/components/AppLogo';
import { promptUnlock } from '@/lib/auth/app-lock';
import { unlockMessage } from '@/lib/auth/app-lock-rules';
import { logoutSession } from '@/lib/session';
import { useAuthStore } from '@/store/authStore';
import { useLockStore } from '@/store/lockStore';
import { spacing } from '@/theme';

/** Covers the app until the person confirms it is them (fingerprint, face or phone PIN). */
export function LockScreen() {
  const email = useAuthStore((s) => s.user?.email);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const prompted = useRef(false);

  const unlock = useCallback(async () => {
    setBusy(true);
    setMessage(null);
    const result = await promptUnlock();
    setBusy(false);
    if (result.success) useLockStore.getState().unlock();
    else setMessage(unlockMessage(result));
  }, []);

  // Ask straight away when the lock screen appears; the button is there to ask again.
  useEffect(() => {
    if (prompted.current) return;
    prompted.current = true;
    void unlock();
  }, [unlock]);

  const signOut = async () => {
    setBusy(true);
    await logoutSession();
    useLockStore.getState().unlock();
    router.replace('/(auth)/sign-in' as Href);
  };

  return (
    <View style={styles.screen} accessibilityViewIsModal>
      <AppLogo height={56} />
      <Title style={styles.center}>SoftdigitIMS is locked</Title>
      {email ? <Muted style={styles.center}>{email}</Muted> : null}
      <View style={styles.actions}>
        <Button label="Unlock" icon="finger-print-outline" size="lg" loading={busy} onPress={() => void unlock()} />
        {message ? (
          <Text style={styles.message} accessibilityRole="alert">
            {message}
          </Text>
        ) : null}
        <Button label="Sign out" variant="ghost" onPress={() => void signOut()} disabled={busy} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.md },
  center: { textAlign: 'center' },
  actions: { alignSelf: 'stretch', gap: spacing.sm, marginTop: spacing.lg },
  message: { color: colors.dangerSolid, textAlign: 'center', fontSize: 14 },
});
