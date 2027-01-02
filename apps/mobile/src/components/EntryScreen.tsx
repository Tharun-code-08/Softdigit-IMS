import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { EntryLines } from '@/components/EntryLines';
import { Badge, Muted, Screen } from '@/components/ui';
import { useEntry } from '@/hooks/use-entries';
import { usePageEnd } from '@/hooks/use-page-end';
import type { EntryKind } from '@/lib/entry-view';
import { colors, spacing, typography } from '@/theme';

const READ_ONLY_NOTE = 'Entries are written and changed on the website.';

/** One journal or payment entry, read only. */
export function EntryScreen({ kind }: { kind: EntryKind }) {
  const end = usePageEnd();
  const { id } = useLocalSearchParams<{ id: string }>();
  const entry = useEntry(kind, id);
  return (
    <Screen>
      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: end }]}>
        {entry.view ? (
          <>
            <View style={styles.badges}>
              <Badge label={entry.view.status} tone="primary" />
            </View>
            <Text style={styles.title} accessibilityRole="header">{entry.view.number}</Text>
          </>
        ) : null}
        <EntryLines entry={entry} />
        {entry.view ? <Muted style={styles.note}>{READ_ONLY_NOTE}</Muted> : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.md, paddingBottom: spacing.xl },
  badges: { flexDirection: 'row' },
  title: { fontSize: typography.size.xl, fontWeight: '700', color: colors.text },
  note: { textAlign: 'center' },
});
