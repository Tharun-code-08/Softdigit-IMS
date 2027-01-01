import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { Ionicons } from '@expo/vector-icons';
import { Panel, Words } from '@/components/crm/bits';
import { Button, IconCircle, Muted } from '@/components/ui';
import type { HistoryIcon, HistoryItem } from '@/lib/crm/history';
import { whenText } from '@/lib/crm/when';
import { spacing } from '@/theme';

const ICON: Record<HistoryIcon, keyof typeof Ionicons.glyphMap> = {
  call: 'call-outline', note: 'create-outline', 'follow-up': 'calendar-outline', person: 'people-outline', added: 'person-add-outline', status: 'flag-outline',
  customer: 'checkmark-circle-outline', quotation: 'document-text-outline', change: 'pencil-outline',
};
const FIRST = 8;

/** What happened, newest first. */
export function HistoryPanel({ items }: { items: readonly HistoryItem[] }) {
  const [all, setAll] = useState(false);
  return (
    <Panel title="History">
      {(all ? items : items.slice(0, FIRST)).map((item) => (
        <View key={item.id} style={styles.item}>
          <IconCircle name={ICON[item.icon]} tone="default" size={32} />
          <View style={styles.main}>
            <Words tone="strong">{item.title}</Words>
            {item.text ? <Words>{item.text}</Words> : null}
            <Muted>{[whenText(item.at), item.by].filter(Boolean).join(' · ')}</Muted>
          </View>
        </View>
      ))}
      {items.length > FIRST ? <Button label={all ? 'Show less' : `Show all ${items.length}`} variant="ghost" size="sm" onPress={() => setAll(!all)} /> : null}
    </Panel>
  );
}

const styles = StyleSheet.create({
  item: { flexDirection: 'row', gap: spacing.md, paddingVertical: spacing.sm },
  main: { flex: 1, gap: 2 },
});
