import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { StepText } from '@/components/two-step/parts';
import { Badge, Button, Card, Muted } from '@/components/ui';
import { twoStepRows, type TwoStepButton, type TwoStepStatus } from '@/lib/two-step-rules';
import { colors, spacing, typography } from '@/theme';

const open = ({ mode }: TwoStepButton) => router.push({ pathname: '/security-setup', params: { mode } } as never);

/** Two-step verification in Settings › Security: each way with On or Off, and what can be done. `hrText`: which way opens HR, for those who have it. */
export function TwoStepCard({ status, error, mayTurnOff, recommended, hrText, onRetry }: {
  status: TwoStepStatus | null;
  error: string | null;
  mayTurnOff: boolean;
  recommended: boolean;
  hrText: string | null;
  onRetry: () => void;
}) {
  if (!status) {
    return (
      <Card style={styles.card}>
        {error ? (
          <>
            <StepText tone="problem">{error}</StepText>
            <Button label="Try again" variant="secondary" onPress={onRetry} />
          </>
        ) : (
          <Muted>Loading…</Muted>
        )}
      </Card>
    );
  }
  const { summary, rows, buttons } = twoStepRows(status, { mayTurnOff, recommended });
  return (
    <Card style={styles.card}>
      <StepText>{summary}</StepText>
      {rows.map((row) => (
        <View key={row.way} style={styles.way} testID={`way-${row.way}`}>
          <View style={styles.head}>
            <Text style={styles.title}>{row.title}</Text>
            <Badge label={row.isOn ? 'On' : 'Off'} tone={row.isOn ? 'success' : 'default'} />
          </View>
          <Muted>{row.text}</Muted>
          {row.buttons.map((button) => <Button key={button.mode} label={button.label} variant={button.mode.startsWith('remove') ? 'ghost' : 'secondary'} onPress={() => open(button)} />)}
        </View>
      ))}
      {hrText ? <StepText>{hrText}</StepText> : null}
      <View>
        {buttons.map((button) => <Button key={button.mode} label={button.label} variant={button.mode === 'off' ? 'ghost' : 'secondary'} onPress={() => open(button)} />)}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.md },
  way: { gap: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: spacing.md },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  title: { flex: 1, fontSize: typography.size.md, fontWeight: '600', color: colors.text },
});
