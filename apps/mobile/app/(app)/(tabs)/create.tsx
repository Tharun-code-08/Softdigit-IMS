import { ScrollView, StyleSheet } from 'react-native';
import { AppBar } from '@/components/AppBar';
import { CreateList } from '@/components/CreateSheet';
import { Screen } from '@/components/ui';
import { useAskAiRoom } from '@/hooks/use-ask-ai';
import { CREATE_WORDS } from '@/lib/shell-words';
import { spacing } from '@/theme';

/** The window of the "+" as a page, for a link that leads here: the button in the bar never does. */
export default function CreatePage() {
  const room = useAskAiRoom();
  return (
    <Screen style={styles.screen}>
      <AppBar title={CREATE_WORDS.title} />
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: spacing.base + room }]}>
        <CreateList app="inventory" />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({ screen: { padding: 0 }, content: { paddingHorizontal: spacing.sm, paddingTop: spacing.base } });
