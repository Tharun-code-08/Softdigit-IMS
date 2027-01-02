import { StyleSheet, View } from 'react-native';
import { Section, Words } from '@/components/kit/Parts';
import { SheetText } from '@/components/kit/Sheet';
import { Button } from '@/components/ui';
import { useUpdateCopy, useWorkCopy } from '@/hooks/use-work-copy';
import { useIsOnline } from '@/lib/network';
import { cutWords, readText, readyLines } from '@/lib/work-copy';
import { spacing } from '@/theme';

/** What this phone has of the company to work with when there is no signal, how old it is, and the button that reads it anew. Nothing for whoever works with none of it. */
export function ReadyWithoutSignal() {
  const { copy } = useWorkCopy();
  const { parts, isUpdating, problem, update } = useUpdateCopy();
  const isOnline = useIsOnline();
  const kept = copy.all();
  const lines = readyLines(kept);
  if (parts.length === 0) return null;
  const cut = cutWords(kept);
  return (
    <Section title="Ready without a signal">
      {lines.length === 0 ? <Words tone="muted">Connect once, so that this phone can keep your products and orders.</Words> : null}
      {lines.map(({ label, readAt }) => (
        <View key={label} style={styles.line} accessible>
          <View style={styles.label}><Words>{label}</Words></View>
          <Words tone="muted">{readText(readAt)}</Words>
        </View>
      ))}
      {cut ? <Words tone="muted">{cut}</Words> : null}
      {problem ? <SheetText tone="problem">{problem}</SheetText> : null}
      <Button label="Update now" icon="refresh" variant="secondary" onPress={update} loading={isUpdating} disabled={!isOnline || isUpdating} />
    </Section>
  );
}

const styles = StyleSheet.create({
  // With large text the time goes under the words.
  line: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.md },
  label: { flexGrow: 1, flexShrink: 1, flexBasis: 160 },
});
