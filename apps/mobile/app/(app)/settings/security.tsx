import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect, type Href } from 'expo-router';
import { Badge, Button, Card, IconCircle, ListRow, Muted, Screen, Subtitle, colors } from '@/components/ui';
import { GoogleButton } from '@/components/GoogleButton';
import { TwoStepCard } from '@/components/two-step/TwoStepCard';
import { confirmAlert } from '@/components/ConfirmSheet';
import { showToast } from '@/components/Toast';
import { useHrAsksTwoStep } from '@/hooks/use-hr-asks-two-step';
import { usePageEnd } from '@/hooks/use-page-end';
import { getAccountSecurity, listSignInSessions, signOutEverywhereElse, signOutSession, type AccountSecurity, type SignInSession } from '@/lib/session';
import { currentSessionId } from '@/lib/device-info';
import { lastUsed, orderSessions, sessionTitle } from '@/lib/account-security-rules';
import { getApiErrorMessage } from '@/lib/api-error';
import { hrTwoStepText } from '@/lib/hr/two-step-for-hr';
import { worksOnlyForHr } from '@/lib/hr/who';
import { getTwoStepStatus } from '@/lib/two-step';
import { canTurnOff, type TwoStepStatus } from '@/lib/two-step-rules';
import { useAuthStore } from '@/store/authStore';
import { spacing, typography } from '@/theme';

/**
 * Settings › Security (mobile roadmap P11): where you are signed in (sign one out, or everywhere
 * else), your mobile number, Google, password and two-step. Sensitive changes ask "Confirm it's
 * you" first (fingerprint / face / PIN, or a code: P10).
 */
export default function SecurityScreen() {
  const end = usePageEnd();
  const [security, setSecurity] = useState<AccountSecurity | null>(null);
  const [sessions, setSessions] = useState<SignInSession[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [twoStep, setTwoStep] = useState<TwoStepStatus | null>(null);
  const [twoStepError, setTwoStepError] = useState<string | null>(null);
  const forHr = useHrAsksTwoStep();
  const hasEmail = useAuthStore((s) => Boolean(s.user?.email));
  const current = currentSessionId();
  // A number to sign in with is not for somebody who works only for HR.
  const showsNumber = !useAuthStore((s) => worksOnlyForHr(s.user));

  const load = useCallback(async () => {
    try {
      const [s, rows] = await Promise.all([getAccountSecurity(), listSignInSessions()]);
      setSecurity(s);
      setSessions(orderSessions(rows, current));
      setError(null);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not load your security settings. Pull down to try again.'));
    }
  }, [current]);

  /** By itself, so that the rest of the page stands without it. */
  const loadTwoStep = useCallback(async () => {
    try {
      setTwoStep(await getTwoStepStatus());
      setTwoStepError(null);
    } catch (err) {
      setTwoStepError(getApiErrorMessage(err, 'Could not load two-step verification. Try again.'));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
      void loadTwoStep();
    }, [load, loadTwoStep]),
  );

  async function run(key: string, action: () => Promise<void>, done: string) {
    setBusy(key);
    try {
      await action();
      showToast(done);
      await load();
    } catch (err) {
      showToast(getApiErrorMessage(err, 'That did not work. Try again.'), 'error');
    } finally {
      setBusy(null);
    }
  }

  const others = sessions.filter((s) => s.id !== current);

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={[styles.body, { paddingBottom: end }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await Promise.all([load(), loadTwoStep()]); setRefreshing(false); }} />}
      >
        {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}

        <Subtitle>Where you’re signed in</Subtitle>
        <Card style={styles.card}>
          {sessions.length === 0 ? <Muted>Loading…</Muted> : null}
          {sessions.map((s) => (
            <View key={s.id} style={styles.session}>
              <View style={styles.sessionText}>
                <Text style={styles.sessionTitle}>{sessionTitle(s)}</Text>
                <Muted>{lastUsed(s.lastSeenAt, Date.now())}</Muted>
                {s.restored ? <Muted>Carried over from another phone</Muted> : null}
              </View>
              {s.id === current ? (
                <Badge label="This phone" tone="primary" />
              ) : (
                <Button
                  label="Sign out"
                  variant="ghost"
                  size="sm"
                  fullWidth={false}
                  loading={busy === s.id}
                  accessibilityLabel={`Sign out ${sessionTitle(s)}`}
                  onPress={() => void run(s.id, () => signOutSession(s.id), 'Signed out')}
                />
              )}
            </View>
          ))}
          {others.length > 0 ? (
            <Button
              label="Sign out everywhere else"
              variant="secondary"
              loading={busy === 'everywhere'}
              onPress={() =>
                confirmAlert('Sign out everywhere else?', 'Every other phone, browser and computer is signed out. This phone stays signed in.', [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Sign out', style: 'destructive', onPress: () => void run('everywhere', async () => { await signOutEverywhereElse(); }, 'Signed out everywhere else') },
                ])
              }
            />
          ) : null}
        </Card>

        <Subtitle>Sign-in</Subtitle>
        <Card style={styles.card}>
          {showsNumber ? (
            <ListRow
              left={<IconCircle name="call-outline" tone="default" size={36} />}
              title="Mobile number"
              subtitle={security?.phone ?? 'Not added'}
              onPress={() => router.push('/settings/phone' as Href)}
            />
          ) : null}
          <ListRow
            left={<IconCircle name="key-outline" tone="default" size={36} />}
            title="Password"
            subtitle="Change it, or set one by email"
            onPress={() => router.push('/settings/password' as Href)}
          />
          <View style={styles.google}>
            <Text style={styles.sessionTitle}>Google</Text>
            {security?.googleConnected ? (
              <View style={styles.row}>
                <Muted style={styles.flex}>{security.googleEmail ?? 'Connected'}</Muted>
                <Badge label="Connected" tone="success" />
              </View>
            ) : security ? (
              <>
                <Muted>Connect Google to sign in with it on this phone and on the website.</Muted>
                <GoogleButton purpose="link" label="Connect Google" onError={(m) => (m ? showToast(m, 'error') : undefined)} />
              </>
            ) : null}
          </View>
        </Card>

        <Subtitle>Two-step verification</Subtitle>
        <TwoStepCard
          status={twoStep}
          error={twoStepError}
          mayTurnOff={canTurnOff(security)}
          recommended={security?.mfaRecommended === true}
          hrText={twoStep && forHr ? hrTwoStepText(twoStep, hasEmail) : null}
          onRetry={() => void loadTwoStep()}
        />

        <ListRow
          left={<IconCircle name="notifications-outline" tone="default" size={36} />}
          title="Notification devices"
          subtitle="Phones that get notifications"
          onPress={() => router.push('/settings/devices' as Href)}
        />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.md, paddingBottom: spacing.xl },
  card: { gap: spacing.md },
  // With large text the button goes below.
  session: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.md, minHeight: 48 },
  sessionText: { flexGrow: 1, flexShrink: 1, flexBasis: 160, gap: 2 },
  sessionTitle: { fontSize: typography.size.md, fontWeight: '600', color: colors.text },
  google: { gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  flex: { flex: 1 },
  error: { color: colors.danger, fontSize: typography.size.base },
});
