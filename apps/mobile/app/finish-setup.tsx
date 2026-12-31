import { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { Redirect, router, type Href } from 'expo-router';
import { useAuthStore } from '@/store/authStore';
import { getWebOrigin, refreshSessionOnce } from '@/api/client';
import { logoutSession } from '@/lib/session';
import { needsSetup, setupCopy } from '@/lib/auth/start-route';
import { PLANS_ON_WEBSITE } from '@/lib/plan-wording';
import { Button, Card, IconCircle, Muted, Screen, Subtitle, Title } from '@/components/ui';
import { spacing } from '@/theme';

/**
 * Shown while the person still has a set-up step (sign-up plan, two-step for their role).
 * The server refuses everything else until it is done. The phone gets its own set-up screens
 * later (P6, P12); until then the step is finished on the website. Only two-step set-up has a
 * button to the website: the other steps lead to the plans, and the app links to none.
 */
export default function FinishSetupScreen() {
  const user = useAuthStore((s) => s.user);
  const accessToken = useAuthStore((s) => s.accessToken);
  const [checking, setChecking] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  if (!accessToken || !user) return <Redirect href="/(auth)/sign-in" />;
  if (!needsSetup(user)) return <Redirect href="/(app)/(tabs)" />;

  const copy = setupCopy(user.onboardingStage);
  const twoStep = user.onboardingStage === 'SECURITY';

  const checkAgain = async () => {
    setChecking(true);
    setNote(null);
    try {
      // A refresh returns the person's current stage.
      await refreshSessionOnce();
      if (needsSetup(useAuthStore.getState().user)) setNote('Not finished yet. Complete the step on the website, then try again.');
      else router.replace('/(app)/(tabs)' as Href);
    } catch {
      setNote('Could not check right now. Check your connection and try again.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <Screen>
      <View style={styles.body}>
        <IconCircle name={user.onboardingStage === 'SECURITY' ? 'shield-checkmark-outline' : 'construct-outline'} tone="default" size={64} />
        <Title style={styles.center}>{copy.title}</Title>
        <Muted style={styles.center}>{copy.message}</Muted>
        <Card style={styles.card}>
          <Subtitle>Signed in as</Subtitle>
          <Muted>{user.email}</Muted>
        </Card>
        {twoStep ? (
          <Button label="Open the website" icon="open-outline" onPress={() => void Linking.openURL(`${getWebOrigin()}/security-setup`)} />
        ) : null}
        {user.onboardingStage === 'PLAN' ? <Muted style={styles.center}>{PLANS_ON_WEBSITE}</Muted> : null}
        <Button label="I’ve finished" variant="secondary" loading={checking} onPress={() => void checkAgain()} />
        {note ? <Muted style={styles.center}>{note}</Muted> : null}
        <Button label="Sign out" variant="ghost" onPress={() => void logoutSession().then(() => router.replace('/(auth)/sign-in' as Href))} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1, justifyContent: 'center', gap: spacing.md, padding: spacing.lg },
  center: { textAlign: 'center' },
  card: { gap: spacing.xs },
});
