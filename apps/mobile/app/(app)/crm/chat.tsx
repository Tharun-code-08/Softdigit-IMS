import { useMemo } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { Words } from '@/components/crm/bits';
import { ChatComposer } from '@/components/crm/ChatComposer';
import { ChatFile } from '@/components/crm/ChatFile';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { StaleNotice } from '@/components/StaleNotice';
import { Button, EmptyState, Muted, Screen } from '@/components/ui';
import { useChat, useCrmAccess } from '@/hooks/use-crm';
import { kindText, tickOf, wentWrong } from '@/lib/crm/chat';
import { leadPage } from '@/lib/crm/crm-links';
import type { ChatMessage } from '@/lib/crm/types';
import { whenText } from '@/lib/crm/when';
import { describeError } from '@/lib/errors';
import { colors, radius, spacing } from '@/theme';

/** One chat with a customer, answered from the shop's number. New messages come by themselves while it is in front. */
export default function ChatScreen() {
  const { id = '' } = useLocalSearchParams<{ id?: string }>();
  const access = useCrmAccess();
  const query = useChat(id);
  const chat = query.data;
  // The list is drawn from its end, so the newest message is in view also when the keyboard comes up.
  const newestFirst = useMemo(() => [...(chat?.messages ?? [])].reverse(), [chat?.messages]);

  if (!id || (query.isError && describeError(query.error).status === 404)) return <Screen><EmptyState icon="chatbubbles-outline" title="Chat not found" message="It is gone, or it belongs to somebody else now." actionLabel="See the chats" onAction={() => router.replace('/crm/inbox' as Href)} /></Screen>;
  if (!chat) return <Screen>{query.isError ? <ErrorState message={describeError(query.error, 'Could not load this chat.').message} onRetry={() => void query.refetch()} /> : <DetailSkeleton />}</Screen>;
  return (
    <Screen style={styles.screen} footer={<ChatComposer key={chat.id} chat={chat} mayWrite={access.write} />}>
      <Stack.Screen options={{ title: chat.name }} />
      <View style={styles.head}>
        <View style={styles.who}><Muted>{[chat.phone, chat.owner ? chat.owner.name : 'Nobody yet'].join(' · ')}</Muted></View>
        {chat.lead ? <Button label="Open the lead" variant="ghost" size="sm" fullWidth={false} onPress={() => router.push(leadPage(chat.lead!.id) as Href)} /> : null}
      </View>
      {query.isError ? <StaleNotice onRetry={() => void query.refetch()} /> : null}
      {newestFirst.length === 0 ? <EmptyState icon="chatbubbles-outline" message="Nothing said yet in this part of the chat." /> : (
        <FlatList
          inverted
          data={newestFirst}
          keyExtractor={(message) => message.id}
          renderItem={({ item }) => <Bubble chatId={chat.id} message={item} />}
          contentContainerStyle={styles.messages}
          keyboardShouldPersistTaps="handled"
          // Drawn from the end, the foot of the list is its top.
          ListFooterComponent={chat.earlier && !chat.earlier.shared ? <Muted>What was said before with another shop is not shown here.</Muted> : undefined}
        />
      )}
    </Screen>
  );
}

function Bubble({ chatId, message }: { chatId: string; message: ChatMessage }) {
  const [note, out] = [message.direction === 'NOTE', message.direction === 'OUT'];
  const below = [message.byAi ? 'AI' : message.by, whenText(message.at), tickOf(message)].filter(Boolean).join(' · ');
  return (
    <View style={[styles.bubble, out && styles.out, note && styles.note]}>
      {note ? <Words tone="strong">Note, only staff see it</Words> : null}
      {message.file ? <ChatFile chatId={chatId} message={message} /> : null}
      {message.body ? <Words>{message.body}</Words> : null}
      {!message.body && !message.file ? <Muted>{`${kindText(message.kind)}: this cannot be shown here`}</Muted> : null}
      {wentWrong(message) ? <Words tone="late">{[below, message.error].filter(Boolean).join('. ')}</Words> : <Muted>{below}</Muted>}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { paddingTop: spacing.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.xs },
  who: { flex: 1 },
  messages: { gap: spacing.sm, paddingVertical: spacing.sm },
  bubble: { alignSelf: 'flex-start', maxWidth: '85%', gap: 2, padding: spacing.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  out: { alignSelf: 'flex-end', backgroundColor: colors.primaryLight },
  note: { alignSelf: 'center', backgroundColor: colors.warningLight, borderColor: colors.warning },
});
