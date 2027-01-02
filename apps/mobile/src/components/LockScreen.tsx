import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Button, Muted, Title, colors } from '@/components/ui';
import { AppLogo } from '@/components/AppLogo';
import { promptUnlock } from '@/lib/auth/app-lock';
import { unlockMessage } from '@/lib/auth/app-lock-rules';
import { readHeldWork } from '@/lib/auth/sign-out-data';
import { heldWords, NOT_READ, NOT_READ_WORDS, type HeldWork } from '@/lib/auth/sign-out-rules';
import { logoutSession } from '@/lib/session';
import { useAuthStore } from '@/store/authStore';
import { useLockStore } from '@/store/lockStore';
import { spacing, typography } from '@/theme';

/** Covers the app until the person confirms it is them (fingerprint, face or phone PIN). */
export function LockScreen() {
  const email = useAuthStore((s) => s.user?.email);
  const userId = useAuthStore((s) => s.user?.id);
  // Asked here on the screen, not in a sheet: what the person has not sent can only be kept from here.
  const [leaving, setLeaving] = useState<HeldWork | null>(null);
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

  const askSignOut = async () => {
    setBusy(true);
    const held = userId ? await readHeldWork(userId).catch(() => null) : null;
    setBusy(false);
    setLeaving(held ?? NOT_READ);
  };

  const signOut = async () => {
    setBusy(true);
    await logoutSession();
    useLockStore.getState().unlock();
    router.replace('/(auth)/sign-in' as Href);
  };

  return (
    <View style={styles.screen} accessibilityViewIsModal>
      {/* With large text there is more than one small phone can show at once. */}
      <ScrollView contentContainerStyle={styles.page}>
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
          {leaving ? (
            <>
              <Muted style={styles.center}>
                {`Sign out? Drafts and downloaded files are removed from this phone.${heldWords(leaving) ? ` It has ${heldWords(leaving)}: kept for you.` : ''}${leaving.isWhole ? '' : ` ${NOT_READ_WORDS}`}`}
              </Muted>
              <Button label="Sign out" variant="danger" onPress={() => void signOut()} disabled={busy} />
              <Button label="Cancel" variant="ghost" onPress={() => setLeaving(null)} disabled={busy} />
            </>
          ) : (
            <Button label="Sign out" variant="ghost" onPress={() => void askSignOut()} disabled={busy} />
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  page: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xl, paddingVertical: spacing['3xl'], gap: spacing.md },
  center: { textAlign: 'center' },
  actions: { alignSelf: 'stretch', gap: spacing.sm, marginTop: spacing.lg },
  message: { color: colors.danger, textAlign: 'center', fontSize: typography.size.base },
});
