import { useState } from 'react';
import { router, type Href } from 'expo-router';
import { ScrollView, StyleSheet, Text } from 'react-native';
import { Button, EmptyState, Screen, colors } from '@/components/ui';
import { describeError } from '@/lib/errors';
import { logoutSession, switchWorkspace } from '@/lib/session';
import { useAuthStore } from '@/store/authStore';
import { spacing } from '@/theme';

const TEXT = {
  title: 'This login is for the HR app',
  message: 'It works only for HR. Use the HR app with it.',
  open: (name: string) => `Open ${name}`,
  signOut: 'Sign out',
  delete: 'Delete my account',
  failed: 'Could not switch workspace.',
};

/** Shown instead of the app to a login the server keeps to HR. */
export function HrOnlyScreen() {
  const user = useAuthStore((s) => s.user);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const others = (user?.workspaces ?? []).filter((w) => w.companyId !== user?.companyId);

  async function open(companyId: string) {
    setBusy(true);
    setError(null);
    try {
      await switchWorkspace(companyId);
      router.replace('/' as Href);
    } catch (err) {
      setError(describeError(err, TEXT.failed).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.body}>
        <EmptyState icon="people-outline" title={TEXT.title} message={TEXT.message} />
        {others.map((w) => (
          <Button key={w.companyId} label={TEXT.open(w.companyName)} variant="secondary" disabled={busy} onPress={() => void open(w.companyId)} />
        ))}
        {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
        <Button label={TEXT.signOut} onPress={() => void logoutSession().then(() => router.replace('/(auth)/sign-in' as Href))} />
        <Button label={TEXT.delete} variant="ghost" onPress={() => router.push('/welcome/delete-account' as Href)} />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { flexGrow: 1, justifyContent: 'center', gap: spacing.md, paddingVertical: spacing.xl },
  error: { color: colors.dangerSolid, fontSize: 14, textAlign: 'center' },
});
