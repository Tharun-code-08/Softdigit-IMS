import { ScrollView, StyleSheet } from 'react-native';
import { router } from 'expo-router';
import { AppBar } from '@/components/AppBar';
import { ListGroup } from '@/components/ListGroup';
import { EmptyState, IconCircle, ListRow, Screen } from '@/components/ui';
import { useSectionLinks } from '@/hooks/use-apps';
import { useAskAiRoom } from '@/hooks/use-ask-ai';
import { TAB_WORDS } from '@/lib/shell-words';
import { spacing } from '@/theme';

/** Accounting › Parties: who owes you and whom you owe. */
export default function PartiesTab() {
  const customers = useSectionLinks('accounting', 'receivables').filter((l) => l.id === 'acc-customers');
  const suppliers = useSectionLinks('accounting', 'payables').filter((l) => l.id === 'acc-suppliers');
  const links = [...customers, ...suppliers];
  const room = useAskAiRoom();
  return (
    <Screen style={styles.screen}>
      <AppBar title={TAB_WORDS.parties} app="accounting" />
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: spacing.base + room }]}>
        {links.length ? (
          <ListGroup>
            {links.map((link) => (
              <ListRow key={link.id} left={<IconCircle name={link.icon} tone="default" size={40} />} title={link.label} onPress={() => router.push(link.route)} />
            ))}
          </ListGroup>
        ) : (
          <EmptyState icon="people-outline" message="Your role can’t see customers or suppliers." />
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({ screen: { padding: 0 }, content: { padding: spacing.base } });
