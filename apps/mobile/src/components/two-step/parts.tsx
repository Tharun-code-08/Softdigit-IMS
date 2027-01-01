import { StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { requestSignOut } from '@/components/SignOutSheet';
import { Button } from '@/components/ui';
import type { CodeStep } from '@/hooks/use-code-step';
import { sendAgainText, type CodeChannel } from '@/lib/one-time-code';
import { colors, radius, spacing, typography } from '@/theme';

/** A sentence of a step. `calm`: something to wait for, which is no mistake of the person. */
export function StepText({ children, tone = 'plain' }: { children: string; tone?: 'plain' | 'problem' | 'calm' }) {
  return (
    <Text
      style={[styles.text, tone === 'problem' && styles.problem, tone === 'calm' && styles.calm]}
      accessibilityRole={tone === 'problem' ? 'alert' : undefined}
      accessibilityLiveRegion={tone === 'plain' ? undefined : 'polite'}
    >
      {children}
    </Text>
  );
}

/** Another code by the same way, or by the other one, which does not wait for it. */
export function SendAgain({ step, channel, channels, onSend }: { step: CodeStep; channel: CodeChannel; channels: Record<CodeChannel, boolean>; onSend: (channel: CodeChannel) => void }) {
  const other: CodeChannel = channel === 'sms' ? 'whatsapp' : 'sms';
  const wait = step.wait(channel);
  return (
    <View>
      <Button label={sendAgainText(wait)} variant="ghost" disabled={wait > 0 || step.busy !== null} onPress={() => onSend(channel)} />
      {channels[other] ? (
        <Button label={other === 'whatsapp' ? 'Send on WhatsApp instead' : 'Send a text message instead'} variant="ghost" disabled={step.wait(other) > 0 || step.busy !== null} onPress={() => onSend(other)} />
      ) : null}
    </View>
  );
}

/** In place of the step: only another sign-in helps. */
export function SignInFirst({ words }: { words: string }) {
  return (
    <>
      <StepText>{words}</StepText>
      <Button
        label="Sign out"
        size="lg"
        onPress={() =>
          void requestSignOut().then((signedOut) => {
            if (signedOut) router.replace('/(auth)/sign-in' as Href);
          })
        }
      />
    </>
  );
}

const styles = StyleSheet.create({
  text: { fontSize: typography.size.base, lineHeight: 20, color: colors.textSecondary },
  problem: { color: colors.danger },
  calm: { padding: spacing.md, borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.warningLight, color: colors.text },
});
