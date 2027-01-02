import { StyleSheet, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Button } from '@/components/ui';
import { useRecordRoute } from '@/hooks/use-record-route';
import { recordName } from '@/lib/ask-ai';
import type { AnswerRecord } from '@/lib/assistant';
import { ASK_WORDS } from '@/lib/assistant-words';
import { spacing } from '@/theme';

/** The records that an answer names, each opening its page over the chat. What this person cannot open is not there. */
export function RecordChips({ records }: { records: readonly AnswerRecord[] }) {
  const routeOf = useRecordRoute();
  const open = records.flatMap((record) => {
    const route = routeOf(record);
    return route ? [{ route, name: recordName(record) }] : [];
  });
  if (open.length === 0) return null;
  return (
    <View style={styles.chips}>
      {open.map(({ route, name }) => <Button key={route} label={name} size="sm" variant="secondary" fullWidth={false} accessibilityLabel={ASK_WORDS.open(name)} onPress={() => router.push(route as Href)} />)}
    </View>
  );
}

const styles = StyleSheet.create({
  // The links below an answer take a tap a little above themselves too.
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.xs, marginBottom: spacing.sm },
});
