import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, AppState, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Stack, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Crypto from 'expo-crypto';
import { useQueryClient } from '@tanstack/react-query';
import type { AxiosError } from 'axios';
import { Thread } from '@/components/kit/Thread';
import { Button, Card, Input, KeyboardAvoider, Muted, Screen } from '@/components/ui';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { SUPPORT_UNREAD_KEY, supportApi } from '@/hooks/use-support';
import { READ_ONLY_MESSAGE } from '@/lib/auth/access-state';
import { onReconnect, useIsOnline } from '@/lib/network';
import {
  botIsWriting,
  draftProblem,
  isActive,
  isResolved,
  isWithBot,
  markPending,
  mayAskForPerson,
  mergeMessages,
  messageToMarkRead,
  OPEN_POLL_MS,
  replyToSay,
  requestLine,
  senderLabel,
  settlePending,
  statusLine,
  SUPPORT_DISCLOSURE,
  SUPPORT_MESSAGE_MAX,
  SUPPORT_NOTE_MAX,
  SUPPORT_NOTE_WORDS,
  supportErrorMessage,
  toRetry,
  type PendingMessage,
  type SupportConversation,
  type SupportMessage,
  type SupportUnread,
} from '@/lib/support-chat';
import { useSupportStore } from '@/store/supportStore';
import { colors, radius, spacing, typography } from '@/theme';

type Row = { kind: 'message'; message: SupportMessage } | { kind: 'pending'; item: PendingMessage };

function errorOf(err: unknown): { status?: number; code?: string } {
  const res = (err as AxiosError<{ code?: string; error?: { code?: string } }>)?.response;
  return { status: res?.status, code: res?.data?.error?.code ?? res?.data?.code };
}

/**
 * Contact support: the same conversation as the web app's support panel, on the same
 * endpoints. The assistant answers first and a person can take over at any time. A message is sent with a key made
 * on the phone and retried with the same key, so a dropped connection never sends it twice. Nothing is saved to disk.
 */
export default function SupportScreen() {
  const draft = useSupportStore((s) => s.draft);
  const setDraft = useSupportStore((s) => s.setDraft);
  const pending = useSupportStore((s) => s.pending);
  const setPending = useSupportStore((s) => s.setPending);
  const wantPerson = useSupportStore((s) => s.wantPerson);
  const setWantPerson = useSupportStore((s) => s.setWantPerson);
  const online = useIsOnline();
  // The server takes no message or rating while the plan is read-only.
  const readOnly = useReadOnlyPlan();
  const queryClient = useQueryClient();

  const [conversation, setConversation] = useState<SupportConversation | null>(null);
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [off, setOff] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  /** The key of what was written here last. Not read off `pending`: an older message that was not sent would count for a new one once this one is. */
  const [written, setWritten] = useState<string>();
  const { bottom } = useSafeAreaInsets();
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const convRef = useRef<SupportConversation | null>(null);
  const messagesRef = useRef<SupportMessage[]>([]);
  const markedRef = useRef<string | null>(null);
  convRef.current = conversation;
  messagesRef.current = messages;

  const merge = useCallback(
    (incoming: SupportMessage[], replace = false) => {
      setMessages((prev) => mergeMessages(prev, incoming, replace));
      setPending((prev) => settlePending(prev, incoming));
    },
    [setPending],
  );

  const refresh = useCallback(async () => {
    try {
      const conv = convRef.current;
      if (conv && conv.status !== 'CLOSED') {
        const page = await supportApi.after(conv.id, messagesRef.current.at(-1)?.id);
        setConversation(page.conversation);
        merge(page.messages);
      } else {
        const thread = await supportApi.current();
        setConversation(thread.conversation);
        merge(thread.messages, true);
      }
      setLoaded(true);
      setLoadError(null);
      setOff(false);
    } catch (err) {
      const { status, code } = errorOf(err);
      if (code === 'SUPPORT_CHAT_OFF') setOff(true);
      setLoadError(supportErrorMessage(status, code, 'Cannot reach support right now. Retrying…'));
    }
  }, [merge]);

  // Poll only while this screen is in front and the app is open; the More tab badge covers the rest.
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => setAppActive(state === 'active'));
    return () => sub.remove();
  }, []);
  const visible = focused && appActive;
  useEffect(() => {
    if (!visible || off) return;
    void refresh();
    const timer = setInterval(() => void refresh(), OPEN_POLL_MS);
    return () => clearInterval(timer);
  }, [visible, off, refresh]);

  const deliver = useCallback(
    async (item: PendingMessage) => {
      setPending((prev) => markPending(prev, item.clientKey, 'sending'));
      try {
        const res = await supportApi.send(item.body, item.clientKey);
        const startedNew = res.conversation.id !== convRef.current?.id;
        setConversation(res.conversation);
        merge([res.message], startedNew);
        setNotice(null);
        if (useSupportStore.getState().wantPerson && isWithBot(res.conversation)) {
          setWantPerson(false);
          const moved = await supportApi.human(res.conversation.id);
          setConversation(moved.conversation);
        }
      } catch (err) {
        setPending((prev) => markPending(prev, item.clientKey, 'failed'));
        const { status, code } = errorOf(err);
        // Offline is shown on the message itself ("Not sent"); say more only for a refusal.
        if (status !== undefined) setNotice(supportErrorMessage(status, code, 'The message was not sent. Try again.'));
      }
    },
    [merge, setPending, setWantPerson],
  );

  // Back online: send what failed, with the same keys.
  useEffect(
    () =>
      onReconnect(() => {
        if (!readOnly) toRetry(useSupportStore.getState().pending).forEach((p) => void deliver(p));
      }),
    [deliver, readOnly],
  );

  // Seen on the phone means seen on the website too: the read marker lives on the server.
  useEffect(() => {
    const conv = convRef.current;
    const messageId = messageToMarkRead({ visible, conversation, messages, alreadyMarked: markedRef.current });
    if (!conv || !messageId || readOnly) return;
    markedRef.current = messageId;
    supportApi
      .read(conv.id, messageId)
      .then((res) => {
        setConversation((c) => (c && c.id === conv.id ? { ...c, unread: res.unread } : c));
        queryClient.setQueryData<SupportUnread>(SUPPORT_UNREAD_KEY, (old) => (old ? { ...old, unread: res.unread } : old));
      })
      .catch(() => {
        markedRef.current = null;
      });
  }, [visible, conversation, messages, queryClient, readOnly]);

  // A reply that arrives while the screen is open is read aloud; the history of the chat is not.
  const heardRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!loaded || !visible) return;
    if (heardRef.current !== undefined) {
      const reply = replyToSay(messages, heardRef.current);
      if (reply) AccessibilityInfo.announceForAccessibility(`${senderLabel(reply.sender)}: ${reply.body}`);
    }
    heardRef.current = messages.at(-1)?.id ?? null;
  }, [messages, loaded, visible]);

  function submit() {
    if (draftProblem(draft)) return;
    const item: PendingMessage = { clientKey: Crypto.randomUUID(), body: draft.trim(), state: 'sending' };
    setPending((prev) => [...prev, item]);
    setWritten(item.clientKey);
    setDraft('');
    void deliver(item);
  }

  async function act(fn: () => Promise<{ conversation: SupportConversation }>) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fn();
      setConversation(res.conversation);
      void refresh();
    } catch (err) {
      const { status, code } = errorOf(err);
      setNotice(supportErrorMessage(status, code, 'That did not work. Check your connection and try again.'));
    } finally {
      setBusy(false);
    }
  }

  const isBot = isWithBot(conversation);
  const rows: Row[] = [...messages.map((message) => ({ kind: 'message' as const, message })), ...pending.map((item) => ({ kind: 'pending' as const, item }))];
  const problem = draft.trim() ? draftProblem(draft) : null;
  const canSend = !off && !problem && draft.trim().length > 0;

  if (off) {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'Support' }} />
        <Card>
          <Text style={styles.body}>{loadError}</Text>
        </Card>
      </Screen>
    );
  }

  const header = (
    <View style={styles.intro}>
      <Card style={styles.statusCard}>
        <Text style={styles.statusText} accessibilityRole="header">
          {statusLine(conversation)}
        </Text>
        {requestLine(conversation) ? (
          <Text style={styles.request} selectable>
            {requestLine(conversation)}
          </Text>
        ) : null}
      </Card>
      {!loaded && !loadError ? (
        <View style={styles.inline}>
          <ActivityIndicator color={colors.primary} />
          <Muted>Loading…</Muted>
        </View>
      ) : null}
      {loadError ? <Text style={styles.error} accessibilityRole="alert">{loadError}</Text> : null}
      {loaded && rows.length === 0 ? <Muted style={styles.disclosure}>{SUPPORT_DISCLOSURE}</Muted> : null}
    </View>
  );

  const footer = (
    <View style={styles.footerArea}>
      {botIsWriting(conversation, messages, pending) ? <Muted style={styles.small}>The assistant is writing…</Muted> : null}
      {conversation && isResolved(conversation) && !readOnly ? (
        <Card style={styles.resolved}>
          {conversation.rating ? (
            <Muted style={styles.small}>Thanks for rating this conversation.</Muted>
          ) : (
            <View style={styles.stars} accessibilityRole="radiogroup" accessibilityLabel="Rate this conversation">
              <Muted style={styles.small}>How did we do?</Muted>
              {[1, 2, 3, 4, 5].map((n) => (
                <Pressable key={n} disabled={busy} onPress={() => void act(() => supportApi.rate(conversation.id, n))} accessibilityRole="button" accessibilityLabel={`${n} of 5`} style={styles.star}>
                  <Ionicons name="star-outline" size={24} color={colors.warning} />
                </Pressable>
              ))}
            </View>
          )}
          {conversation.canReopen ? (
            <Pressable disabled={busy} onPress={() => void act(() => supportApi.reopen(conversation.id))} style={styles.tap} accessibilityRole="button">
              <Text style={styles.link}>Reopen this conversation</Text>
            </Pressable>
          ) : null}
          <Muted style={styles.small}>Writing a new message starts a new conversation.</Muted>
        </Card>
      ) : null}
    </View>
  );

  return (
    // The foot of the page stays clear of the navigation bar of the phone.
    <Screen style={{ ...styles.screen, paddingBottom: bottom }}>
      <Stack.Screen options={{ title: 'Support' }} />
      <KeyboardAvoider>
        <Thread
          rows={rows}
          rowId={(row) => (row.kind === 'message' ? row.message.id : row.item.clientKey)}
          talk={conversation?.id ?? ''}
          newest={`${messages.length}|${pending.length}`}
          written={written}
          header={header}
          footer={footer}
          renderRow={(row) => {
            if (row.kind === 'pending') {
              const p = row.item;
              return (
                <View style={styles.rowUser}>
                  <View style={[styles.bubble, styles.bubbleUser, styles.bubblePending]}>
                    <Text style={[styles.body, styles.userText]}>{p.body}</Text>
                  </View>
                  {p.state === 'sending' ? (
                    <Muted style={styles.small}>{online ? 'Sending…' : 'Waiting for a connection…'}</Muted>
                  ) : readOnly ? (
                    <Text style={styles.failed}>Not sent</Text>
                  ) : (
                    <Pressable onPress={() => void deliver(p)} style={styles.tap} accessibilityRole="button">
                      <Text style={styles.failed}>Not sent. Try again</Text>
                    </Pressable>
                  )}
                </View>
              );
            }
            const m = row.message;
            if (m.sender === 'SYSTEM') return <Muted style={styles.system}>{m.body}</Muted>;
            const mine = m.sender === 'USER';
            return (
              <View style={mine ? styles.rowUser : styles.rowOther}>
                <Muted style={styles.sender}>{senderLabel(m.sender)}</Muted>
                <View style={[styles.bubble, mine ? styles.bubbleUser : m.sender === 'AGENT' ? styles.bubbleAgent : styles.bubbleBot]}>
                  <Text style={[styles.body, mine && styles.userText]} selectable>
                    {m.body}
                  </Text>
                </View>
                {m.sender === 'BOT' && !readOnly ? <ThumbsRow conversationId={convRef.current?.id} messageId={m.id} helpful={m.helpful} onRate={(value) => setMessages((prev) => prev.map((row2) => (row2.id === m.id ? { ...row2, helpful: value } : row2)))} /> : null}
              </View>
            );
          }}
        />
        {notice ? (
          <Text style={[styles.error, styles.noticeBar]} accessibilityRole="alert">
            {notice}
          </Text>
        ) : null}
        {readOnly ? (
          <Muted style={styles.readOnly}>{READ_ONLY_MESSAGE}</Muted>
        ) : (
          <>
            <View style={styles.actions}>
              {mayAskForPerson(conversation) ? (
                <Pressable
                  disabled={busy}
                  onPress={() => (isBot && conversation ? void act(() => supportApi.human(conversation.id)) : setWantPerson(!wantPerson))}
                  style={[styles.chip, wantPerson && !isBot && styles.chipOn]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isBot ? undefined : wantPerson }}
                >
                  <Ionicons name="person-outline" size={14} color={colors.text} />
                  <Text style={styles.chipText}>{!isBot && wantPerson ? 'Your next message goes to a person' : 'Talk to a person'}</Text>
                </Pressable>
              ) : null}
              {isActive(conversation) && conversation ? (
                <Pressable disabled={busy} onPress={() => void act(() => supportApi.resolve(conversation.id))} style={styles.chip} accessibilityRole="button">
                  <Text style={styles.chipText}>My question is answered</Text>
                </Pressable>
              ) : null}
            </View>
            <View style={styles.composer}>
              <TextInput
                value={draft}
                onChangeText={setDraft}
                placeholder="Describe what you need help with"
                placeholderTextColor={colors.muted}
                multiline
                maxLength={SUPPORT_MESSAGE_MAX}
                style={styles.input}
                accessibilityLabel="Message to support"
              />
              <Pressable onPress={submit} disabled={!canSend} style={[styles.send, !canSend && styles.disabled]} accessibilityRole="button" accessibilityLabel="Send" accessibilityState={{ disabled: !canSend }}>
                <Ionicons name="send" size={18} color={colors.onPrimary} />
              </Pressable>
            </View>
            {problem ? <Text style={[styles.error, styles.noticeBar]} accessibilityRole="alert">{problem}</Text> : null}
          </>
        )}
      </KeyboardAvoider>
    </Screen>
  );
}

/**
 * Was this reply helpful? Under an assistant reply: two taps, then a quiet marker. The rating goes to the same
 * endpoint the web uses; a "Not helpful" can carry a note, which the support team reads as a wrong-answer report.
 */
function ThumbsRow({ conversationId, messageId, helpful, onRate }: { conversationId?: string; messageId: string; helpful: boolean | null; onRate: (value: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const note = useSupportStore((s) => (s.note?.messageId === messageId ? s.note.text : null));
  const setNote = useSupportStore((s) => s.setNote);

  const rate = async (value: boolean, said?: string) => {
    if (!conversationId) return;
    setBusy(true);
    try {
      await supportApi.helpful(conversationId, messageId, value, said);
      onRate(value);
      setNote(value || said ? null : { messageId, text: '' });
    } catch {
      // The rating is optional; on a failure the taps and the note stay for the next try.
    } finally {
      setBusy(false);
    }
  };

  if (helpful === null && conversationId) {
    return (
      <View style={styles.thumbs}>
        <Pressable disabled={busy} onPress={() => void rate(true)} accessibilityRole="button" accessibilityLabel="This reply was helpful" style={styles.tap}>
          <Muted style={styles.small}>Helpful</Muted>
        </Pressable>
        <Pressable disabled={busy} onPress={() => void rate(false)} accessibilityRole="button" accessibilityLabel="This reply was not helpful" style={styles.tap}>
          <Muted style={styles.small}>Not helpful</Muted>
        </Pressable>
      </View>
    );
  }
  return (
    <View style={styles.noteBox}>
      <Muted style={styles.small}>{helpful ? 'Marked helpful' : 'Marked not helpful'}</Muted>
      {note !== null && helpful === false ? (
        <>
          <Input
            value={note}
            onChangeText={(text) => setNote({ messageId, text })}
            placeholder={SUPPORT_NOTE_WORDS.placeholder}
            accessibilityLabel={SUPPORT_NOTE_WORDS.label}
            maxLength={SUPPORT_NOTE_MAX}
            multiline
          />
          <View style={styles.thumbs}>
            <Button label={SUPPORT_NOTE_WORDS.send} size="sm" fullWidth={false} disabled={!note.trim()} loading={busy} onPress={() => void rate(false, note.trim())} />
            <Button label={SUPPORT_NOTE_WORDS.skip} size="sm" variant="ghost" fullWidth={false} onPress={() => setNote(null)} />
          </View>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  intro: { gap: spacing.sm, marginBottom: spacing.sm },
  statusCard: { marginBottom: 0, backgroundColor: colors.primaryLight, borderColor: colors.primaryLight },
  statusText: { color: colors.primaryText, fontSize: typography.size.sm },
  request: { color: colors.primaryText, fontSize: typography.size.sm, fontWeight: typography.weight.semibold, marginTop: spacing.xs },
  noteBox: { alignSelf: 'stretch', gap: spacing.xs },
  inline: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  disclosure: { fontSize: typography.size.sm },
  rowUser: { alignItems: 'flex-end', gap: 2 },
  rowOther: { alignItems: 'flex-start', gap: 2 },
  sender: { fontSize: typography.size.xs },
  bubble: { maxWidth: '86%', borderRadius: radius.xl, paddingVertical: spacing.sm, paddingHorizontal: spacing.md },
  bubbleUser: { backgroundColor: colors.primary },
  bubblePending: { opacity: 0.7 },
  bubbleAgent: { backgroundColor: colors.primaryLight, borderWidth: 1, borderColor: colors.primary },
  bubbleBot: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
  body: { color: colors.text, fontSize: typography.size.base, lineHeight: typography.size.base * typography.lineHeight.normal },
  userText: { color: colors.onPrimary },
  system: { textAlign: 'center', fontSize: typography.size.xs, paddingVertical: spacing.xs },
  small: { fontSize: typography.size.xs },
  thumbs: { flexDirection: 'row', gap: spacing.md, marginTop: 2 },
  failed: { color: colors.danger, fontSize: typography.size.xs, fontWeight: typography.weight.semibold },
  error: { color: colors.danger, fontSize: typography.size.sm },
  noticeBar: { paddingHorizontal: spacing.base, paddingVertical: spacing.xs },
  footerArea: { gap: spacing.sm, marginTop: spacing.sm },
  resolved: { gap: spacing.sm },
  stars: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  star: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  tap: { minHeight: 48, justifyContent: 'center' },
  link: { color: colors.primaryText, fontWeight: typography.weight.semibold, fontSize: typography.size.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingHorizontal: spacing.base, paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.card },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderColor: colors.fieldBorder, borderRadius: 999, paddingVertical: spacing.xs, paddingHorizontal: spacing.md, minHeight: 48 },
  chipOn: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
  chipText: { flexShrink: 1, color: colors.text, fontSize: typography.size.sm },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm, paddingHorizontal: spacing.base, paddingVertical: spacing.sm, backgroundColor: colors.card },
  input: { flex: 1, minHeight: 48, maxHeight: 120, borderWidth: 1, borderColor: colors.fieldBorder, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, color: colors.text, fontSize: typography.size.base, backgroundColor: colors.bg },
  send: { width: 48, height: 48, borderRadius: radius.md, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.5 },
  readOnly: { padding: spacing.base, textAlign: 'center' },
});
