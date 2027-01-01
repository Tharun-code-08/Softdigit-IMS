import { useState } from 'react';
import { Pressable, Share, StyleSheet, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StepText } from '@/components/two-step/parts';
import { Button, Card } from '@/components/ui';
import { backupCodesText, canContinueFromCodes } from '@/lib/two-step-rules';
import { colors, spacing, typography } from '@/theme';

/** The backup codes, shown this once: to share or write down, and a tick that they are saved. */
export function BackupCodes({ codes, email, note, busy, onDone }: { codes: string[]; email: string | null; note?: string | null; busy: boolean; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  return (
    <>
      <StepText>Each code signs you in once, if you lose your phone. Keep them somewhere safe; they are not shown again.</StepText>
      <Card style={styles.codes}>
        {codes.map((code) => (
          <Text key={code} selectable style={styles.code}>{code}</Text>
        ))}
      </Card>
      <Button label="Share or save" icon="share-outline" variant="secondary" onPress={() => void Share.share({ message: backupCodesText(codes, email) }).catch(() => undefined)} />
      <Pressable style={styles.check} onPress={() => setSaved(!saved)} accessibilityRole="checkbox" accessibilityState={{ checked: saved }} testID="two-step-saved">
        <Ionicons name={saved ? 'checkbox' : 'square-outline'} size={24} color={saved ? colors.primary : colors.muted} />
        <Text style={styles.checkText}>I’ve saved my backup codes</Text>
      </Pressable>
      {note ? <StepText>{note}</StepText> : null}
      <Button label="Continue" size="lg" loading={busy} disabled={!canContinueFromCodes(codes, saved)} onPress={onDone} />
    </>
  );
}

const styles = StyleSheet.create({
  codes: { gap: spacing.xs, alignItems: 'center', marginBottom: 0 },
  code: { fontSize: typography.size.lg, fontWeight: '600', letterSpacing: 2, color: colors.text },
  check: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48 },
  checkText: { color: colors.text, fontSize: typography.size.md, flex: 1 },
});
