import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Linking, StyleSheet, Text } from 'react-native';
import { CodeInput } from '@/components/CodeInput';
import { StepText } from '@/components/two-step/parts';
import { ProofCode } from '@/components/two-step/ProofCode';
import { Button, Card, Muted, Subtitle } from '@/components/ui';
import { useCodeStep } from '@/hooks/use-code-step';
import { confirmAppSetup, startAppSetup, type AppSetupStarted } from '@/lib/two-step';
import { AUTHENTICATOR_APPS, groupedKey, isAuthenticatorLink, isSixDigits, type TwoStepStatus } from '@/lib/two-step-rules';
import { colors, spacing, typography } from '@/theme';

/** Said in place of the error of the phone, which has the link with the key in it. */
const NO_APP = `No authenticator app on this phone. Install ${AUTHENTICATOR_APPS} (free), then tap again, or type the key below.`;

/**
 * An authenticator app: open it with the server's link, or type the key, or scan the picture from another device; then a code
 * from it. Beside mobile codes a code from the mobile comes first.
 */
export function AppSetup({ status, button, finish, onSignInFirst }: {
  status: TwoStepStatus;
  button: string;
  /** Runs the last request and shows what comes after it; it throws what this step has to show. */
  finish: (work: () => Promise<string[] | null>) => Promise<void>;
  onSignInFirst: (words: string) => void;
}) {
  const needsProof = status.enabled;
  const [setup, setSetup] = useState<AppSetupStarted | null>(null);
  const [noApp, setNoApp] = useState(false);
  const step = useCodeStep(onSignInFirst);

  async function begin(proofCode?: string) {
    setSetup(await startAppSetup(proofCode));
    step.clear();
  }
  const load = () => void step.run('sending', () => begin());
  useEffect(() => {
    if (!needsProof) load();
    // Once, when the person has chosen the app.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!setup) {
    if (needsProof) return <ProofCode status={status} button="Continue" onProof={({ code }) => begin(code)} onSignInFirst={onSignInFirst} />;
    if (!step.problem) return <ActivityIndicator size="large" color={colors.primary} style={styles.loading} />;
    return (
      <>
        <StepText tone="problem">{step.problem}</StepText>
        <Button label="Try again" variant="secondary" loading={step.busy !== null} onPress={load} />
      </>
    );
  }

  async function openApp(link: string) {
    if (!isAuthenticatorLink(link)) return;
    try {
      await Linking.openURL(link);
      setNoApp(false);
    } catch {
      setNoApp(true);
    }
  }
  function startAgain() {
    step.clear();
    setSetup(null);
    if (!needsProof) load();
  }
  const verify = (code: string) => {
    if (isSixDigits(code)) void step.run('checking', () => finish(() => confirmAppSetup(setup.challengeToken, code)));
  };

  return (
    <>
      <Button label="Open in authenticator app" icon="open-outline" size="lg" onPress={() => void openApp(setup.otpAuthUrl)} />
      {noApp ? <StepText>{NO_APP}</StepText> : null}
      <Card style={styles.card}>
        <Subtitle>Or type this key</Subtitle>
        <Text selectable style={styles.key} testID="two-step-key">{groupedKey(setup.manualCode)}</Text>
        <Muted>Press and hold to copy.</Muted>
        {setup.qrCodeDataUrl ? (
          <>
            <Subtitle>Or scan from another device</Subtitle>
            <Image source={{ uri: setup.qrCodeDataUrl }} style={styles.qr} accessibilityLabel="QR code for your authenticator app" />
          </>
        ) : null}
      </Card>
      <StepText>Then type the 6-digit code the app shows.</StepText>
      <CodeInput testID="two-step-code" accessibilityLabel="Authenticator code" value={step.code} onChangeText={step.type} onComplete={verify} />
      {step.problem ? <StepText tone="problem">{step.problem}</StepText> : null}
      <Button label={button} size="lg" loading={step.busy === 'checking'} disabled={!isSixDigits(step.code) || step.busy !== null} onPress={() => verify(step.code)} />
      <Button label="Start again with a new key" variant="ghost" disabled={step.busy !== null} onPress={startAgain} />
    </>
  );
}

const styles = StyleSheet.create({
  loading: { paddingVertical: spacing.xl },
  card: { gap: spacing.sm, alignItems: 'center', marginBottom: 0 },
  key: { fontSize: typography.size.lg, fontWeight: '700', letterSpacing: 1, color: colors.text, textAlign: 'center' },
  // White also in the dark colours: a camera needs the contrast.
  qr: { width: 200, height: 200, backgroundColor: '#FFFFFF' },
});
