import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router, Stack, type Href } from 'expo-router';
import { chooseAction, confirmAction } from '@/components/ConfirmSheet';
import { FilterChips } from '@/components/FilterChips';
import { EditFooter } from '@/components/kit/EditFooter';
import { TextField } from '@/components/kit/Fields';
import { FormSheet } from '@/components/kit/FormSheet';
import { ListPage } from '@/components/kit/ListPage';
import { showToast } from '@/components/Toast';
import { Badge, IconButton, Screen } from '@/components/ui';
import { NotOnThisPhone } from '@/components/Unavailable';
import { readChatTitle, useChatList, useDeleteChat, useRenameChat } from '@/hooks/use-assistant';
import { useEditForm } from '@/hooks/use-edit-form';
import { useListAddress } from '@/hooks/use-list-address';
import { usePhoneSwitchedOff } from '@/hooks/use-phone-switches';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { getApiErrorMessage } from '@/lib/api-error';
import type { ChatSummary } from '@/lib/assistant';
import { CHAT_LIST_WORDS } from '@/lib/assistant-words';
import { CHAT_FILTERS, CHAT_TITLE_MAX, chatListRows, type ChatListRow } from '@/lib/chat-list';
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
  // Renaming and deleting are changes: none while the plan has ended.
  const planEnded = useReadOnlyPlan();
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search', source: ['app', 'whatsapp'] });
  const chats = useChatList(asked.source ?? 'all', asked.search);
  const remove = useDeleteChat();
  const activeId = useAssistantStore((s) => s.activeId);
  const [renaming, setRenaming] = useState<ChatSummary | null>(null);

  async function onDelete(chat: ChatSummary) {
    const isSure = await confirmAction({ title: CHAT_LIST_WORDS.deleteTitle, message: CHAT_LIST_WORDS.deleteMessage(chat.title), confirmLabel: CHAT_LIST_WORDS.delete, tone: 'danger' });
    if (!isSure) return;
    try {
      await remove.mutateAsync(chat.id);
      showToast(CHAT_LIST_WORDS.deleted);
    } catch (error) {
      showToast(getApiErrorMessage(error, CHAT_LIST_WORDS.notDeleted), 'error', 4000);
    }
  }

  async function askWhat(chat: ChatSummary) {
    const chosen = await chooseAction({
      title: chat.title,
      icon: 'chatbubbles-outline',
      choices: [{ value: 'rename', label: CHAT_LIST_WORDS.rename }, { value: 'delete', label: CHAT_LIST_WORDS.delete, isDanger: true }, { value: 'back', label: CHAT_LIST_WORDS.cancel }],
    });
    if (chosen === 'rename') setRenaming(chat);
    if (chosen === 'delete') await onDelete(chat);
  }

  function renderRow(row: ChatListRow) {
    if (row.kind === 'day') return <Text style={styles.day} accessibilityRole="header">{row.label}</Text>;
    const { chat } = row;
    const fromWhatsApp = chat.source === 'whatsapp';
    const isOpen = chat.id === activeId;
    return (
      <View style={[styles.row, isOpen && styles.current]}>
        <Pressable style={({ pressed }) => [styles.open, pressed && styles.pressed]} onPress={() => showChat(chat.id)} accessibilityRole="button" accessibilityLabel={chat.title} accessibilityState={{ selected: isOpen }}>
          <Text style={styles.title} numberOfLines={2}>{chat.title}</Text>
          {fromWhatsApp ? <Badge label={CHAT_LIST_WORDS.whatsapp} tone="success" /> : null}
        </Pressable>
        {fromWhatsApp || planEnded ? null : <IconButton icon="ellipsis-vertical" variant="plain" accessibilityLabel={CHAT_LIST_WORDS.actions(chat.title)} onPress={() => void askWhat(chat)} />}
      </View>
    );
  }

  return (
    <>
      <ListPage<ChatListRow>
        list={{ ...chats, rows: chatListRows(chats.rows, Date.now()), rowId: ({ key }) => key }}
        about="your chats"
        part={JSON.stringify(asked)}
        search={{ value: asked.search, placeholder: CHAT_LIST_WORDS.search, onSearch: (search) => change({ search }) }}
        empty={{ icon: 'chatbubbles-outline', message: CHAT_LIST_WORDS.empty }}
        add={{ label: CHAT_LIST_WORDS.newChat, onPress: () => showChat(null) }}
        isFiltered={isFiltered}
        onShowAll={showAll}
        renderItem={renderRow}
      >
        <FilterChips options={CHAT_FILTERS} value={asked.source ?? 'all'} onChange={(source) => change({ source: source === 'all' ? '' : source })} />
      </ListPage>
      {renaming ? <RenameSheet chat={renaming} onClose={() => setRenaming(null)} /> : null}
    </>
  );
}

const isSameName = (one: string, other: string) => one.trim() === other.trim();

function RenameSheet({ chat, onClose }: { chat: ChatSummary; onClose: () => void }) {
  const rename = useRenameChat();
  const openedOf = (title: string) => ({ version: title, values: { title: title.slice(0, CHAT_TITLE_MAX) } });
  const form = useEditForm<{ title: string }>({
    form: `chat-name:${chat.id}`,
    keepsDraft: false,
    opened: openedOf(chat.title),
    read: async () => openedOf(await readChatTitle(chat.id)),
    send: ({ values }) => rename.mutateAsync({ chatId: chat.id, title: values.title.trim() }),
    stands: { title: isSameName },
    what: 'name',
    saved: CHAT_LIST_WORDS.renamed,
    onSaved: onClose,
  });
  const save = () => void form.submit(form.values.title.trim() ? {} : { title: CHAT_LIST_WORDS.nameNeeded });
  return (
    <FormSheet title={CHAT_LIST_WORDS.renameTitle} form={form} foot={<EditFooter {...form.foot} label={CHAT_LIST_WORDS.save} onSave={save} />} onClose={onClose}>
      <TextField label={CHAT_LIST_WORDS.renameLabel} {...form.field('title')} maxLength={CHAT_TITLE_MAX} autoFocus onSubmitEditing={save} />
    </FormSheet>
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
  screen: { paddingBottom: 0 },
  day: { color: colors.muted, fontSize: typography.size.xs, fontWeight: typography.weight.semibold, textTransform: 'uppercase', letterSpacing: 0.5, paddingTop: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg },
  current: { borderColor: colors.primary },
  open: { flex: 1, minHeight: 52, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.lg },
  pressed: { backgroundColor: colors.pressed },
  title: { flexGrow: 1, flexShrink: 1, flexBasis: 160, color: colors.text, fontSize: typography.size.base },
});
