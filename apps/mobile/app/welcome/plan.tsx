import { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { Button, Card, IconCircle, Muted, Screen, Subtitle, Title, colors } from '@/components/ui';
import { getWebOrigin } from '@/api/client';
import { getWelcomePlan, refreshStage, startTrialWithGoogle, startTrialWithVerifiedNumber } from '@/lib/welcome';
import { trialPath, type WelcomePlan } from '@/lib/welcome-rules';
import { setupRoute } from '@/lib/auth/start-route';
import { getApiErrorMessage } from '@/lib/api-error';
import { logoutSession } from '@/lib/session';
import { useAuthStore } from '@/store/authStore';
import { spacing } from '@/theme';

/**
 * Sign-up set-up, step 2 (mobile roadmap P6): the free trial in the app, with the number proved
 * at sign-up as the proof (no second code), or the linked Google account. The paid plans are
 * chosen on the website until buying in the app exists (Android, R1/P16).
 */
export default function PlanScreen() {
  const [plan, setPlan] = useState<WelcomePlan | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoadError(null);
    void getWelcomePlan().then(setPlan).catch((err) => setLoadError(getApiErrorMessage(err, 'Could not load your plan options.')));
  }, []);
  useEffect(load, [load]);

  const goOn = () => router.replace(setupRoute(useAuthStore.getState().user?.onboardingStage) as Href);
  const done = () => router.replace('/' as Href);

  async function startTrial() {
    if (!plan) return;
    // Accepted at sign-up already (same terms): no second checkbox on the number path.
    const askTerms = !(plan.termsAccepted && trialPath(plan) === 'verified-number');
    if (askTerms && !agreed) {
      setError('Accept the terms and privacy policy to start the trial.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (trialPath(plan) === 'verified-number') await startTrialWithVerifiedNumber(false, askTerms);
      else await startTrialWithGoogle(false);
      done();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not start the trial. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  async function checkWebsite() {
    setBusy(true);
    setError(null);
    try {
      const stage = await refreshStage();
      if (stage === 'DONE') done();
      else if (stage !== 'PLAN') goOn();
      else setError('Not finished yet. Choose a plan on the website, then try again.');
    } catch {
      setError('Could not check right now. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  if (loadError) {
    return (
      <Screen style={{ justifyContent: 'center' }}>
        <Text style={styles.error}>{loadError}</Text>
        <Button label="Try again" onPress={load} />
      </Screen>
    );
  }
  if (!plan) {
    return (
      <Screen style={{ justifyContent: 'center' }}>
        <Muted style={styles.center}>Loading…</Muted>
      </Screen>
    );
  }

  const path = trialPath(plan);
  const inAppTrial = path === 'verified-number' || path === 'google';

  return (
    <Screen>
      <ScrollView contentContainerStyle={styles.body}>
        <Title style={styles.center}>Choose how to start</Title>
        <Muted style={styles.center}>{plan.firstName ? `${plan.firstName}, your` : 'Your'} workspace is ready to be set up.</Muted>

        {inAppTrial ? (
          <Card style={styles.card}>
            <View style={styles.row}>
              <IconCircle name="gift-outline" tone="success" size={40} />
              <View style={styles.text}>
                <Subtitle>Free trial</Subtitle>
                <Muted>
                  {path === 'verified-number'
                    ? `Try everything free. Your number ${plan.trial.phoneMasked ?? ''} is already confirmed, so there is no other code.`
                    : 'Try everything free. Your Google account confirms it is you.'}
                </Muted>
              </View>
            </View>
            {plan.termsAccepted && path === 'verified-number' ? null : (
            <Pressable style={styles.check} onPress={() => setAgreed(!agreed)} accessibilityRole="checkbox" accessibilityState={{ checked: agreed }} testID="plan-terms">
              <Ionicons name={agreed ? 'checkbox' : 'square-outline'} size={24} color={agreed ? colors.primary : colors.muted} />
              <Text style={styles.checkText}>
                I agree to the{' '}
                <Text style={styles.link} onPress={() => void Linking.openURL(`${getWebOrigin()}/terms`)}>Terms of Service</Text> and the{' '}
                <Text style={styles.link} onPress={() => void Linking.openURL(`${getWebOrigin()}/privacy`)}>Privacy Policy</Text>.
              </Text>
            </Pressable>
            )}
            {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
            <Button label="Start free trial" size="lg" onPress={() => void startTrial()} loading={busy} />
          </Card>
        ) : (
          <Card style={styles.card}>
            <Subtitle>{path === 'used' ? 'Your free trial has been used' : 'Free trial'}</Subtitle>
            <Muted>
              {path === 'used'
                ? 'This account or number has already had a free trial. Choose a paid plan on the website to continue.'
                : 'Start the free trial on the website, then come back here.'}
            </Muted>
          </Card>
        )}

        <Card style={styles.card}>
          <Subtitle>Paid plans</Subtitle>
          <Muted>Paid plans are chosen on the website for now. Then come back and tap “I’ve finished”.</Muted>
          <Muted style={styles.small}>Created your account in this app? On the website’s sign-in page, use “Forgot password” to set a password first.</Muted>
          <Button label="Open the website" variant="secondary" icon="open-outline" onPress={() => void Linking.openURL(`${getWebOrigin()}/welcome/plan`)} />
          <Button label="I’ve finished" variant="ghost" onPress={() => void checkWebsite()} disabled={busy} />
          {!inAppTrial && error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
        </Card>

        <Button label="Sign out" variant="ghost" onPress={() => void logoutSession().then(() => router.replace('/(auth)/sign-in' as Href))} />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.md, paddingVertical: spacing.xl },
  center: { textAlign: 'center' },
  card: { gap: spacing.md },
  row: { flexDirection: 'row', gap: spacing.md, alignItems: 'center' },
  text: { flex: 1, gap: spacing.xs },
  check: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, minHeight: 44 },
  checkText: { flex: 1, color: colors.text, fontSize: 14, lineHeight: 20 },
  link: { color: colors.primaryText, fontWeight: '600' },
  error: { color: colors.dangerSolid, fontSize: 14, textAlign: 'center' },
  small: { fontSize: 12 },
});
