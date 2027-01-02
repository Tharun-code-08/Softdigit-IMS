import { ScrollView, StyleSheet } from 'react-native';
import { AppBar } from '@/components/AppBar';
import { CreateList } from '@/components/CreateSheet';
import { Screen } from '@/components/ui';
import { useAskAiRoom } from '@/hooks/use-ask-ai';
import { CREATE_WORDS } from '@/lib/shell-words';
import { spacing } from '@/theme';

/** The window of the "+" as a page, for a link that leads here: the button in the bar never does. */
export default function AccountingCreatePage() {
  const room = useAskAiRoom();
  return (
    <Screen style={styles.screen}>
      <AppBar title={CREATE_WORDS.title} app="accounting" />
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: spacing.base + room }]}>
        <CreateList app="accounting" />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({ screen: { padding: 0 }, content: { paddingHorizontal: spacing.sm, paddingTop: spacing.base } });
