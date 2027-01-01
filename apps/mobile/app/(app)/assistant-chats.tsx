import { useState } from 'react';
import { FlatList, KeyboardAvoidingView, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { router, Stack, type Href } from 'expo-router';
import { AppModal } from '@/components/AppModal';
import { confirmAction } from '@/components/ConfirmSheet';
import { ErrorState } from '@/components/ErrorState';
import { FilterChips } from '@/components/FilterChips';
import { ListFooterLoader } from '@/components/ListFooterLoader';
import { ListSkeleton } from '@/components/ListSkeleton';
import { SearchBar } from '@/components/SearchBar';
import { StaleNotice } from '@/components/StaleNotice';
import { showToast } from '@/components/Toast';
import { Badge, Button, Card, EmptyState, IconButton, Input, Muted, Screen } from '@/components/ui';
import { NotOnThisPhone } from '@/components/Unavailable';
import { useChatList, useDeleteChat, useRenameChat } from '@/hooks/use-assistant';
import { usePhoneSwitchedOff } from '@/hooks/use-phone-switches';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { getApiErrorMessage } from '@/lib/api-error';
import type { ChatSummary } from '@/lib/assistant';
import { CHAT_LIST_WORDS } from '@/lib/assistant-words';
import { CHAT_FILTERS, CHAT_TITLE_MAX, chatListRows, type ChatFilter, type ChatListRow } from '@/lib/chat-list';
import { useIsOnline } from '@/lib/network';
import { useAssistantStore } from '@/store/assistantStore';
import { colors, radius, spacing, typography } from '@/theme';

/** Back to the chat, with the chosen one open. */
function showChat(chatId: string | null) {
  useAssistantStore.getState().openChat(chatId);
  if (router.canGoBack()) router.back();
  else router.replace('/assistant' as Href);
}

/** Every saved chat by day, the app's and WhatsApp's, with search; app chats can be renamed and deleted. */
function ChatList() {
  const online = useIsOnline();
  // Renaming and deleting are changes: none while the plan has ended.
  const planEnded = useReadOnlyPlan();
  const [filter, setFilter] = useState<ChatFilter>('all');
  const [search, setSearch] = useState('');
  const query = useChatList(filter, search, true);
  const rename = useRenameChat();
  const remove = useDeleteChat();
  const activeId = useAssistantStore((s) => s.activeId);
  const [open, setOpen] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<ChatSummary | null>(null);
  const [title, setTitle] = useState('');
  const [renameProblem, setRenameProblem] = useState<string | null>(null);

  const rows = chatListRows(query.data?.pages.flatMap((p) => p.chats) ?? [], Date.now());

  async function onDelete(chat: ChatSummary) {
    const yes = await confirmAction({ title: CHAT_LIST_WORDS.deleteTitle, message: CHAT_LIST_WORDS.deleteMessage(chat.title), confirmLabel: CHAT_LIST_WORDS.delete, tone: 'danger' });
    if (!yes) return;
    try {
      await remove.mutateAsync(chat.id);
      setOpen(null);
      showToast(CHAT_LIST_WORDS.deleted);
    } catch (err) {
      showToast(getApiErrorMessage(err, CHAT_LIST_WORDS.notDeleted), 'error', 4000);
    }
  }

  async function saveName() {
    const next = title.trim();
    if (!renaming || !next) return;
    try {
      await rename.mutateAsync({ chatId: renaming.id, title: next });
      setRenaming(null);
      setOpen(null);
    } catch (err) {
      // Said in the box: a message under this dialog would not be seen.
      setRenameProblem(getApiErrorMessage(err, CHAT_LIST_WORDS.notRenamed));
    }
  }

  function renderRow({ item }: { item: ChatListRow }) {
    if (item.kind === 'day') {
      return (
        <Text style={styles.day} accessibilityRole="header">
          {item.label}
        </Text>
      );
    }
    const chat = item.chat;
    const fromWhatsApp = chat.source === 'whatsapp';
    return (
      <View style={[styles.row, chat.id === activeId && styles.current]}>
        <View style={styles.line}>
          <Pressable style={styles.open} onPress={() => showChat(chat.id)} accessibilityRole="button" accessibilityLabel={chat.title} accessibilityState={{ selected: chat.id === activeId }}>
            <Text style={styles.title} numberOfLines={2}>
              {chat.title}
            </Text>
            {fromWhatsApp ? <Badge label={CHAT_LIST_WORDS.whatsapp} tone="success" /> : null}
          </Pressable>
          {fromWhatsApp || planEnded ? null : (
            <IconButton icon="ellipsis-vertical" variant="plain" accessibilityLabel={CHAT_LIST_WORDS.actions(chat.title)} onPress={() => setOpen((id) => (id === chat.id ? null : chat.id))} />
          )}
        </View>
        {open === chat.id ? (
          <View style={styles.actions}>
            <Button
              label={CHAT_LIST_WORDS.rename}
              variant="secondary"
              size="sm"
              icon="create-outline"
              fullWidth={false}
              disabled={!online}
              onPress={() => {
                setTitle(chat.title.slice(0, CHAT_TITLE_MAX));
                setRenameProblem(null);
                setRenaming(chat);
              }}
            />
            <Button label={CHAT_LIST_WORDS.delete} variant="danger" size="sm" icon="trash-outline" fullWidth={false} disabled={!online || remove.isPending} onPress={() => void onDelete(chat)} />
          </View>
        ) : null}
      </View>
    );
  }

  return (
    <>
      <View style={styles.top}>
        <Button label={CHAT_LIST_WORDS.newChat} icon="add" onPress={() => showChat(null)} />
        <SearchBar placeholder={CHAT_LIST_WORDS.search} onSearch={setSearch} style={styles.search} />
        <FilterChips options={CHAT_FILTERS} value={filter} onChange={(value) => setFilter(value as ChatFilter)} />
      </View>
      {query.isPending ? (
        <ListSkeleton />
      ) : query.isError && !query.data ? (
        <ErrorState message={`${CHAT_LIST_WORDS.failed} ${getApiErrorMessage(query.error)}`} onRetry={() => void query.refetch()} />
      ) : (
        <>
          {query.isRefetchError ? <StaleNotice onRetry={() => void query.refetch()} /> : null}
          <FlatList
            data={rows}
            keyExtractor={(row) => row.key}
            renderItem={renderRow}
            contentContainerStyle={styles.list}
            onEndReached={() => {
              // After a failed page, only the person asks again.
              if (query.hasNextPage && !query.isFetchingNextPage && !query.isFetchNextPageError) void query.fetchNextPage();
            }}
            onEndReachedThreshold={0.5}
            refreshControl={<RefreshControl refreshing={query.isRefetching && !query.isFetchingNextPage} onRefresh={() => void query.refetch()} />}
            ListEmptyComponent={<EmptyState icon="chatbubbles-outline" message={search || filter !== 'all' ? CHAT_LIST_WORDS.noneFound : CHAT_LIST_WORDS.empty} />}
            ListFooterComponent={
              query.isFetchNextPageError ? (
                <View style={styles.more}>
                  <Muted>{CHAT_LIST_WORDS.moreFailed}</Muted>
                  <Button label={CHAT_LIST_WORDS.tryAgain} variant="secondary" size="sm" fullWidth={false} onPress={() => void query.fetchNextPage()} />
                </View>
              ) : (
                <ListFooterLoader loading={query.isFetchingNextPage} />
              )
            }
            keyboardShouldPersistTaps="handled"
          />
        </>
      )}
      <AppModal visible={!!renaming} transparent animationType="fade" onRequestClose={() => setRenaming(null)}>
        <KeyboardAvoidingView style={styles.dialogWrap} behavior="padding">
          <Card style={styles.dialog}>
            <Input
              label={CHAT_LIST_WORDS.renameLabel}
              value={title}
              onChangeText={(next) => {
                setTitle(next);
                setRenameProblem(null);
              }}
              error={renameProblem}
              maxLength={CHAT_TITLE_MAX}
              autoFocus
              onSubmitEditing={() => void saveName()}
            />
            <Button label={CHAT_LIST_WORDS.save} onPress={() => void saveName()} loading={rename.isPending} disabled={!title.trim() || !online} />
            <Button label={CHAT_LIST_WORDS.cancel} variant="ghost" onPress={() => setRenaming(null)} />
          </Card>
        </KeyboardAvoidingView>
      </AppModal>
    </>
  );
}

export default function AssistantChatsScreen() {
  const off = usePhoneSwitchedOff('assistant');
  return (
    <>
      <Stack.Screen options={{ title: CHAT_LIST_WORDS.title, headerShown: true, headerStyle: { backgroundColor: colors.card }, headerTintColor: colors.text }} />
      {off ? (
        <NotOnThisPhone />
      ) : (
        <Screen style={styles.screen}>
          <ChatList />
        </Screen>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  top: { paddingHorizontal: spacing.base, paddingTop: spacing.base, gap: spacing.sm },
  search: { marginBottom: 0 },
  list: { paddingHorizontal: spacing.base, paddingBottom: spacing.xl },
  day: { color: colors.muted, fontSize: typography.size.xs, fontWeight: typography.weight.semibold, textTransform: 'uppercase', letterSpacing: 0.5, paddingTop: spacing.md, paddingBottom: spacing.xs },
  row: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, marginBottom: spacing.sm },
  current: { borderColor: colors.primary },
  line: { flexDirection: 'row', alignItems: 'center' },
  open: { flex: 1, minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  title: { flex: 1, color: colors.text, fontSize: typography.size.base },
  actions: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.md, paddingBottom: spacing.md },
  dialogWrap: { flex: 1, justifyContent: 'center', padding: spacing.lg, backgroundColor: colors.overlay },
  dialog: { marginBottom: 0, gap: spacing.sm },
  more: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.md },
});
