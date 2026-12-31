import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { AllowanceRing } from '@/components/assistant/AllowanceRing';
import { DraftCard } from '@/components/assistant/DraftCard';
import { Action, MessageRow, UserBubble } from '@/components/assistant/MessageRow';
import { OutgoingStatus, Working } from '@/components/assistant/TurnStatus';
import { SelectSheet } from '@/components/SelectSheet';
import { showToast } from '@/components/Toast';
import { Button, Card, IconButton, KeyboardAvoider, Muted, Screen } from '@/components/ui';
import { useAssistantChat, useAssistantChats, useAssistantStatus, useAssistantUsage, useDecideDraft, useRateReply, useSendQuestion } from '@/hooks/use-assistant';
import { useSupportUnread } from '@/hooks/use-support';
import { getApiErrorMessage } from '@/lib/api-error';
import {
  ASSISTANT_SUGGESTIONS,
  indiaDay,
  limitReachedWords,
  phoneText,
  plainText,
  QUESTION_MAX,
  REPORT_REASONS,
  shownDraft,
  websitePage,
  type ChatMessage,
  type ReportReason,
} from '@/lib/assistant';
import { chatRows, findSent, hasLivePending, hasNewReply, nextStaleAt, type ChatRow } from '@/lib/assistant-turn';
import { useIsOnline } from '@/lib/network';
import { useAssistantStore } from '@/store/assistantStore';
import { colors, radius, spacing, typography } from '@/theme';

const NEW_CHAT = 'new';
const statusOf = (err: unknown) => (err as { response?: { status?: number } } | null)?.response?.status;

/**
 * Ask AI on the phone: the same saved chats as the website, as the signed-in user. It answers from the company's data
 * and drafts changes; nothing changes until Approve. A question is answered even if the phone goes away, so a lost
 * request is looked up again rather than shown as an error. Reading photos and files, and checking long lists, are
 * on the website for now. Opened with a `page` param (a phone path), questions say what the person was looking at.
 */
export default function AssistantScreen() {
  const params = useLocalSearchParams<{ page?: string | string[] }>();
  const page = websitePage(params.page);
  const online = useIsOnline();
  const status = useAssistantStatus();
  const support = useSupportUnread();
  const switchedOff = status.data?.switchedOff === true;
  const unavailable = status.data?.available === false;
  const ready = !status.isPending && !switchedOff;

  const activeId = useAssistantStore((s) => s.activeId);
  const resumed = useAssistantStore((s) => s.resumed);
  const draftText = useAssistantStore((s) => s.draftText);
  const outgoing = useAssistantStore((s) => s.outgoing);
  const keys = useAssistantStore((s) => s.keys);
  const setDraftText = useAssistantStore((s) => s.setDraftText);
  const openChat = useAssistantStore((s) => s.openChat);

  const usage = useAssistantUsage(ready);
  const chats = useAssistantChats(ready);
  const chat = useAssistantChat(activeId, ready);
  const { send, resend } = useSendQuestion();
  const decide = useDecideDraft();
  const rate = useRateReply();
  const [pickingChat, setPickingChat] = useState(false);
  const [reporting, setReporting] = useState<string | null>(null);
  const listRef = useRef<FlatList<ChatRow>>(null);
  const [tick, setTick] = useState(0);
  /** The last message when a wait for an answer began; null while nothing is awaited. */
  const awaitedAfter = useRef<{ lastId: string | null } | null>(null);

  const detail = activeId ? chat.data : undefined;
  const messages = useMemo(() => detail?.messages ?? [], [detail]);
  const draft = shownDraft(detail?.draft);
  const rows = chatRows(messages, outgoing, activeId, Date.now());
  const limitReached = usage.data?.state === 'reached';
  /** After a start of the app, the latest chat is being fetched. */
  const choosing = ready && !resumed && !chats.isError;
  const loading = status.isPending || choosing || (ready && !!activeId && chat.isPending);
  const answering = hasLivePending(messages, Date.now());
  // Nothing is sent into a chat that has not loaded: its messages are how a lost question is told from an old one.
  const busy = loading || (!!activeId && !detail) || answering || (!!outgoing && outgoing.phase !== 'failed');
  const canSend = !!draftText.trim() && !busy && online && !unavailable;
  /** A question asked in another chat is still being answered. */
  const busyElsewhere = !!outgoing && outgoing.phase !== 'failed' && outgoing.chatId !== activeId;

  // Nothing else redraws the screen when a pending question gets too old to wait for: Try again appears then.
  useEffect(() => {
    const at = nextStaleAt(messages, Date.now());
    if (at === null) return;
    const timer = setTimeout(() => setTick((n) => n + 1), Math.max(0, at - Date.now()) + 500);
    return () => clearTimeout(timer);
  }, [messages, tick]);

  // The first visit after the app started opens the latest chat, so an answer still being written is there.
  useEffect(() => {
    if (resumed || !chats.data) return;
    openChat(activeId ?? (outgoing ? null : (chats.data.chats[0]?.id ?? null)));
  }, [resumed, chats.data, activeId, outgoing, openChat]);

  // A chat deleted on another device.
  const gone = !!activeId && statusOf(chat.error) === 404;
  useEffect(() => {
    if (gone) openChat(null);
  }, [gone, openChat]);

  // The saved chat already shows the question on its way (a reload found it first): the chat takes it from here.
  useEffect(() => {
    if (!outgoing || outgoing.chatId !== activeId) return;
    const store = useAssistantStore.getState();
    if (outgoing.turnId) {
      // Try again that failed here, though the saved chat now has an answer from it.
      if (outgoing.phase === 'failed' && hasNewReply(messages, outgoing.turnId, outgoing.knownIds)) store.setOutgoing(null);
      return;
    }
    const saved = findSent(messages, outgoing);
    if (!saved || (saved.outcome === 'pending' && outgoing.phase !== 'failed')) return;
    if (saved.turnId) store.rememberKey(saved.turnId, outgoing.clientKey);
    store.setOutgoing(null);
  }, [messages, outgoing, activeId]);

  // Say a new answer aloud once: only one that was being waited for, not the history of an opened chat.
  const awaiting = answering || decide.isPending || (!!outgoing && outgoing.chatId === activeId && outgoing.phase !== 'failed');
  useEffect(() => {
    const last = messages[messages.length - 1];
    if (awaiting) {
      awaitedAfter.current ??= { lastId: last?.id ?? null };
      return;
    }
    const waited = awaitedAfter.current;
    awaitedAfter.current = null;
    if (waited && last?.role === 'assistant' && last.id !== waited.lastId) AccessibilityInfo.announceForAccessibility(plainText(phoneText(last.text)));
  }, [awaiting, messages]);

  useEffect(() => {
    const t = setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 50);
    return () => clearTimeout(t);
  }, [rows.length, messages.length, draft?.id, outgoing?.phase]);

  /** The person opens another chat: what it already holds is not a new answer. */
  function switchTo(chatId: string | null) {
    if (chatId !== activeId) awaitedAfter.current = null;
    openChat(chatId);
  }

  function ask(question: string) {
    const text = question.trim();
    if (!text || busy || !online || unavailable) return;
    if (text === draftText.trim()) setDraftText('');
    send({ text, page });
  }

  /** The key of a turn sent from this phone is known; without it the question goes back in the box. */
  function tryAgain(turnId: string | null) {
    const question = messages.find((m) => m.role === 'user' && m.turnId === turnId);
    if (!turnId || !question) return;
    const clientKey = keys[turnId];
    if (clientKey) send({ text: question.text, page, retry: { turnId, clientKey } });
    else setDraftText(question.text);
  }

  function retryAction(turnId: string | null, isLast: boolean) {
    if (!turnId || limitReached || unavailable || busy || !online) return null;
    if (keys[turnId]) return <Action label="Try again" onPress={() => tryAgain(turnId)} />;
    return isLast ? <Action label="Ask again" accessibilityLabel="Put this question back in the box" onPress={() => tryAgain(turnId)} /> : null;
  }

  async function decideDraft(how: 'approve' | 'cancel') {
    if (!draft || !activeId || !online) return;
    try {
      const result = await decide.mutateAsync({ chatId: activeId, draftId: draft.id, how });
      if (result.kind === 'replied') {
        if (!result.decision.message) Alert.alert('Ask AI', plainText(result.decision.reply));
      } else if (result.lost === 'waiting') {
        Alert.alert('Not confirmed', 'The server did not reply, and the draft is still waiting. Check your connection and try again.');
      } else if (result.lost !== 'decided') {
        Alert.alert('Not known yet', 'The server did not reply. Open Ask AI again in a moment to see the result before doing it another way.');
      }
    } catch (err) {
      Alert.alert(how === 'approve' ? 'Not approved' : 'Not cancelled', getApiErrorMessage(err, 'That did not go through. Try again.'));
    }
  }

  function feedback(messageId: string, value: 'up' | 'down' | null, reason?: ReportReason) {
    if (!activeId) return;
    rate.mutate(
      { chatId: activeId, messageId, value, reason },
      {
        onSuccess: () => {
          if (reason) showToast('Report sent. Thank you.');
        },
        onError: (err) => showToast(getApiErrorMessage(err, 'That was not saved. Try again.'), 'error'),
      },
    );
  }

  function renderRow({ item, index }: { item: ChatRow; index: number }) {
    if (item.kind === 'outgoing') {
      return (
        <View style={styles.turn}>
          <UserBubble text={item.outgoing.text} faded={item.outgoing.phase === 'failed'} />
          <OutgoingStatus outgoing={item.outgoing} online={online} onRetry={limitReached || !online ? undefined : resend} />
        </View>
      );
    }
    if (item.kind === 'status') {
      const { turnId } = item.outgoing;
      return <OutgoingStatus outgoing={item.outgoing} online={online} onRetry={turnId && !limitReached && online ? () => tryAgain(turnId) : undefined} />;
    }
    if (item.kind === 'waiting') return <Working online={online} />;
    if (item.kind === 'stale') {
      return (
        <View style={styles.after}>
          <Muted style={styles.small}>No answer came for this.</Muted>
          {retryAction(item.message.turnId, index === rows.length - 1)}
        </View>
      );
    }
    const message: ChatMessage = item.message;
    const again = message.role === 'assistant' && message.outcome === 'failed' ? retryAction(message.turnId, index === rows.length - 1) : null;
    return (
      <View style={styles.turn}>
        <MessageRow message={message} onRate={(value) => feedback(message.id, message.feedback?.value === value ? null : value)} onReport={() => setReporting(message.id)} />
        {again ? <View style={styles.after}>{again}</View> : null}
      </View>
    );
  }

  if (switchedOff) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Ask AI', headerRight: () => null }} />
        <Card>
          <Text style={styles.body}>The AI assistant is turned off for your workspace.</Text>
        </Card>
        {support.data?.available ? <Button label="Contact support" icon="chatbubbles-outline" onPress={() => router.push('/support' as Href)} /> : null}
      </Screen>
    );
  }

  const header = (
    <View style={styles.intro}>
      {unavailable ? (
        <Card style={styles.notice}>
          <Text style={styles.noticeText}>The assistant isn’t set up yet. An administrator needs to finish setting it up.</Text>
        </Card>
      ) : null}
      {loading ? (
        <View style={styles.loading}>
          <ActivityIndicator color={colors.primary} />
          <Muted>Loading…</Muted>
        </View>
      ) : null}
      {activeId && chat.isError && !gone && !detail ? (
        <View style={styles.intro}>
          <Text style={styles.error} accessibilityRole="alert">
            {getApiErrorMessage(chat.error, 'This chat could not be loaded.')}
          </Text>
          <Button label="Try again" variant="secondary" onPress={() => void chat.refetch()} />
        </View>
      ) : null}
      {!loading && !activeId && !outgoing ? (
        <>
          <Muted>Ask about your stock, sales, purchases or how to do something. I can also prepare orders, receipts, payments and new products for you to approve.</Muted>
          <Muted>To have a photo, a file or a long list read, use the website.</Muted>
          {unavailable
            ? null
            : ASSISTANT_SUGGESTIONS.map((s) => (
                <Pressable key={s} onPress={() => ask(s)} disabled={busy || !online} style={({ pressed }) => [styles.suggestion, pressed && styles.pressed]} accessibilityRole="button">
                  <Text style={styles.body}>{s}</Text>
                </Pressable>
              ))}
        </>
      ) : null}
    </View>
  );

  const footer = draft ? (
    <DraftCard
      draft={draft}
      busy={decide.isPending && decide.variables?.draftId === draft.id ? decide.variables.how : null}
      disabled={!online || busy}
      onApprove={() => void decideDraft('approve')}
      onCancel={() => void decideDraft('cancel')}
    />
  ) : undefined;

  const chatOptions = [{ value: NEW_CHAT, label: 'New chat' }, ...(chats.data?.chats ?? []).map((c) => ({ value: c.id, label: c.title, description: indiaDay(c.updatedAt) }))];

  return (
    <Screen style={styles.screen}>
      <Stack.Screen
        options={{
          title: 'Ask AI',
          headerRight: () => (
            <View style={styles.headerActions}>
              {usage.data ? <AllowanceRing usage={usage.data} /> : null}
              <IconButton
                icon="time-outline"
                variant="plain"
                accessibilityLabel="Your chats"
                onPress={() => {
                  setPickingChat(true);
                  void chats.refetch();
                }}
              />
              <IconButton icon="create-outline" variant="plain" accessibilityLabel="Start a new chat" onPress={() => switchTo(null)} />
            </View>
          ),
        }}
      />
      <KeyboardAvoider resetKey={pickingChat || !!reporting}>
        <FlatList
          ref={listRef}
          data={rows}
          keyExtractor={(row) => row.key}
          contentContainerStyle={styles.list}
          ListHeaderComponent={header}
          ListFooterComponent={footer}
          keyboardShouldPersistTaps="handled"
          renderItem={renderRow}
        />
        {usage.data && limitReached ? (
          <Text style={styles.limit} accessibilityRole="alert">
            {limitReachedWords(usage.data)}
          </Text>
        ) : null}
        {busyElsewhere ? <Muted style={styles.busyLine}>Finishing your last question…</Muted> : null}
        <View style={styles.composer}>
          <TextInput
            value={draftText}
            onChangeText={setDraftText}
            placeholder={unavailable ? 'The assistant is not set up yet' : 'Ask about stock, sales, purchases…'}
            placeholderTextColor={colors.muted}
            editable={!unavailable}
            multiline
            maxLength={QUESTION_MAX}
            style={styles.input}
            accessibilityLabel="Ask the AI assistant"
          />
          <Pressable
            onPress={() => ask(draftText)}
            disabled={!canSend}
            style={({ pressed }) => [styles.sendButton, pressed && styles.pressedPrimary, !canSend && styles.disabled]}
            accessibilityRole="button"
            accessibilityLabel="Send"
            accessibilityState={{ disabled: !canSend, busy }}
          >
            <Ionicons name="send" size={18} color={colors.onPrimary} />
          </Pressable>
        </View>
        <Text style={styles.footnote}>AI answer: check it before you approve.</Text>
      </KeyboardAvoider>
      <SelectSheet
        visible={pickingChat}
        title="Your chats"
        options={chatOptions}
        value={activeId ?? NEW_CHAT}
        onSelect={(id) => switchTo(id === NEW_CHAT ? null : id)}
        onClose={() => setPickingChat(false)}
      />
      <SelectSheet
        visible={!!reporting}
        title="Report this answer"
        options={REPORT_REASONS}
        value=""
        onSelect={(reason) => {
          if (reporting) feedback(reporting, 'down', reason as ReportReason);
        }}
        onClose={() => setReporting(null)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  list: { padding: spacing.base, gap: spacing.sm },
  intro: { gap: spacing.sm },
  turn: { gap: spacing.xs },
  after: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  small: { fontSize: typography.size.xs },
  busyLine: { fontSize: typography.size.xs, paddingHorizontal: spacing.base, paddingVertical: spacing.xs },
  loading: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  notice: { backgroundColor: colors.warningLight, marginBottom: 0 },
  noticeText: { color: colors.text, fontSize: typography.size.sm },
  suggestion: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, paddingVertical: spacing.md, paddingHorizontal: spacing.base, backgroundColor: colors.card },
  body: { color: colors.text, fontSize: typography.size.base },
  error: { color: colors.danger, fontSize: typography.size.sm },
  limit: { color: colors.text, fontSize: typography.size.sm, backgroundColor: colors.warningLight, paddingHorizontal: spacing.base, paddingVertical: spacing.sm },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm, paddingHorizontal: spacing.base, paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.card },
  input: { flex: 1, minHeight: 44, maxHeight: 120, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, color: colors.text, fontSize: typography.size.base, backgroundColor: colors.bg },
  sendButton: { width: 44, height: 44, borderRadius: radius.md, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  pressed: { backgroundColor: colors.pressed },
  pressedPrimary: { backgroundColor: colors.primaryDark },
  disabled: { opacity: 0.5 },
  footnote: { fontSize: typography.size.xs, color: colors.muted, textAlign: 'center', paddingVertical: spacing.xs, backgroundColor: colors.card },
});
