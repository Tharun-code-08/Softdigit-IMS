import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, Stack, useFocusEffect, type Href } from 'expo-router';
import { AboutChip, Suggestions } from '@/components/assistant/AboutRecord';
import { AllowanceRing } from '@/components/assistant/AllowanceRing';
import { DraftCard } from '@/components/assistant/DraftCard';
import { DraftDone } from '@/components/assistant/DraftDone';
import { Action, MessageRow, UserBubble } from '@/components/assistant/MessageRow';
import { PhotoSheet } from '@/components/assistant/PhotoSheet';
import { PhotoViewer } from '@/components/assistant/ReadingPhotos';
import { ReplyText } from '@/components/assistant/ReplyText';
import { OutgoingStatus, Working } from '@/components/assistant/TurnStatus';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { Thread } from '@/components/kit/Thread';
import { SelectSheet } from '@/components/SelectSheet';
import { showToast } from '@/components/Toast';
import { Button, Card, IconButton, KeyboardAvoider, Muted, Screen } from '@/components/ui';
import { fetchOlderMessages, useAssistantChat, useAssistantChats, useAssistantStatus, useAssistantUsage, useContinueChat, useRateReply, useSendQuestion } from '@/hooks/use-assistant';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { usePhoneSwitchedOff } from '@/hooks/use-phone-switches';
import { useSupportUnread } from '@/hooks/use-support';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useServerCan } from '@/hooks/use-server-can';
import { READ_ONLY_MESSAGE } from '@/lib/auth/access-state';
import { getApiErrorMessage } from '@/lib/api-error';
import { askedAbout, questionPage, suggestionsFor } from '@/lib/ask-ai';
import {
  ASSISTANT_SUGGESTIONS,
  limitReachedWords,
  phoneText,
  plainText,
  QUESTION_MAX,
  REPORT_REASONS,
  shownDraft,
  type ChatMessage,
  type ReportReason,
} from '@/lib/assistant';
import { draftName } from '@/lib/assistant-draft';
import { chatRows, findSent, hasLivePending, hasNewReply, nextStaleAt, type ChatRow } from '@/lib/assistant-turn';
import { ASK_WORDS, CHAT_WORDS, PHOTO_WORDS } from '@/lib/assistant-words';
import { addOlder, withOlder, type Older } from '@/lib/chat-list';
import { photoTurnText, readingPages, type LocalPhoto, type ReadingPage } from '@/lib/chat-photos';
import { useIsOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { useAssistantStore } from '@/store/assistantStore';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme';

const statusOf = (err: unknown) => (err as { response?: { status?: number } } | null)?.response?.status;
const codeOf = (err: unknown) => (err as { response?: { data?: { error?: { code?: string } } } } | null)?.response?.data?.error?.code;

/**
 * Ask AI on the phone: the same saved chats as the website, as the signed-in user. It answers from the company's data
 * and drafts changes; nothing changes until Approve. A question is answered even if the phone goes away, so a lost
 * request is looked up again rather than shown as an error. A paper can be photographed and its lines checked before
 * approving. A WhatsApp chat is read here and carried on in a new app chat. It is opened with `openAskAi`
 * (lib/open-ask-ai), which says what the person was looking at: the questions carry it along.
 */
export default function AssistantScreen() {
  const takesRecords = useServerCan('ask-about-records');
  const from = useAssistantStore((s) => s.from);
  const openedOn = useAssistantStore((s) => s.about);
  const askFrom = useAssistantStore((s) => s.askFrom);
  const setChatPage = useAssistantStore((s) => s.setChatPage);
  const pagesOfTurns = useAssistantStore((s) => s.pages);
  const user = useAuthStore((s) => s.user);
  const modules = useMobileConfig({ passive: true }).data?.modules;
  const page = questionPage(openedOn, from);
  /** Said to the person only where the server opens the record by itself. */
  const about = askedAbout(openedOn, takesRecords);
  const online = useIsOnline();
  const status = useAssistantStatus();
  const support = useSupportUnread();
  const listsOff = usePhoneSwitchedOff('assistant-lists');
  const photosOff = usePhoneSwitchedOff('assistant-photos');
  const companyId = useAuthStore((s) => s.user?.companyId ?? null);
  const switchedOff = status.data?.switchedOff === true;
  const notSetUp = status.data?.available === false;
  /** The plan has ended: the server takes no question, decision or rating. */
  const planEnded = useReadOnlyPlan();
  const unavailable = notSetUp || planEnded;
  const ready = !status.isPending && !switchedOff;

  const activeId = useAssistantStore((s) => s.activeId);
  const resumed = useAssistantStore((s) => s.resumed);
  const draftText = useAssistantStore((s) => s.draftText);
  const outgoing = useAssistantStore((s) => s.outgoing);
  const keys = useAssistantStore((s) => s.keys);
  const sentPhotos = useAssistantStore((s) => s.photos);
  const finished = useAssistantStore((s) => (s.activeId ? s.finished[s.activeId] : undefined));
  const setDraftText = useAssistantStore((s) => s.setDraftText);
  const openChat = useAssistantStore((s) => s.openChat);

  const usage = useAssistantUsage(ready);
  const chats = useAssistantChats(ready);
  const chat = useAssistantChat(activeId, ready);
  const { send, sendPhotos, resend } = useSendQuestion();
  const carryOn = useContinueChat();
  const rate = useRateReply();
  const [reporting, setReporting] = useState<string | null>(null);
  const [addingPhotos, setAddingPhotos] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [viewer, setViewer] = useState<{ pages: ReadingPage[]; at: number } | null>(null);
  const [older, setOlder] = useState<Older | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [tick, setTick] = useState(0);
  /** The last message when a wait for an answer began; null while nothing is awaited. */
  const awaitedAfter = useRef<{ chatId: string | null; lastId: string | null } | null>(null);

  const detail = activeId ? chat.data : undefined;
  /** The newest page of the chat; older pages are held apart so that a refresh does not drop them. */
  const latest = useMemo(() => detail?.messages ?? [], [detail]);
  const held = older && older.chatId === activeId ? older : null;
  const messages = useMemo(() => (held ? withOlder(held.messages, latest) : latest), [held, latest]);
  const olderCursor = held ? held.cursor : detail?.hasMore ? (detail.olderCursor ?? null) : null;
  const readOnly = detail?.chat.readOnly === true;
  const draft = shownDraft(detail?.draft);
  const rows = chatRows(messages, outgoing, activeId, Date.now());
  const limitReached = usage.data?.state === 'reached';
  /** After a start of the app, the latest chat is being fetched. */
  const choosing = ready && !resumed && !chats.isError;
  const loading = status.isPending || choosing || (ready && !!activeId && chat.isPending);
  const answering = hasLivePending(latest, Date.now());
  // Nothing is sent into a chat that has not loaded: its messages are how a lost question is told from an old one.
  const busy = loading || (!!activeId && !detail) || answering || (!!outgoing && outgoing.phase !== 'failed');
  const canSend = !!draftText.trim() && !busy && online && !unavailable;
  const readsPhotos = status.data?.readsDocuments === true && !photosOff && !unavailable;
  /** A question asked in another chat is still being answered. */
  const busyElsewhere = !!outgoing && outgoing.phase !== 'failed' && outgoing.chatId !== activeId;

  // The one draft that waits, when it is not the one on screen.
  const waiting = (activeId ? detail?.waitingDraft : chats.data?.waitingDraft) ?? null;
  const elsewhere = waiting && waiting.id !== draft?.id && (waiting.chatId === null || waiting.chatId !== activeId) ? waiting : null;
  const draftPages = draft?.list ? readingPages(messages.flatMap((m) => m.photos ?? []), draft.list.readingNumber ?? -1) : [];

  // The round button shows that an answer came while this page was not in front.
  useFocusEffect(
    useCallback(() => {
      setChatPage('front');
      return () => setChatPage('below');
    }, [setChatPage]),
  );
  useEffect(() => () => setChatPage('closed'), [setChatPage]);

  // Nothing else redraws the screen when a pending question gets too old to wait for: Try again appears then.
  useEffect(() => {
    const at = nextStaleAt(latest, Date.now());
    if (at === null) return;
    const timer = setTimeout(() => setTick((n) => n + 1), Math.max(0, at - Date.now()) + 500);
    return () => clearTimeout(timer);
  }, [latest, tick]);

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
      if (outgoing.phase === 'failed' && hasNewReply(latest, outgoing.turnId, outgoing.knownIds)) store.setOutgoing(null);
      return;
    }
    const saved = findSent(latest, outgoing);
    if (!saved || (saved.outcome === 'pending' && outgoing.phase !== 'failed')) return;
    if (saved.turnId) {
      store.rememberKey(saved.turnId, outgoing.clientKey, outgoing.page);
      if (outgoing.photos) store.rememberPhotos(saved.turnId, outgoing.photos);
    }
    store.setOutgoing(null);
  }, [latest, outgoing, activeId]);

  // Say a new answer aloud once: only one that was being waited for, not the history of an opened chat.
  const awaiting = answering || (!!outgoing && outgoing.chatId === activeId && outgoing.phase !== 'failed');
  useEffect(() => {
    const last = latest[latest.length - 1];
    const before = awaitedAfter.current;
    // Another chat was opened: what it already holds is not a new answer.
    if (before && before.chatId !== null && before.chatId !== activeId) awaitedAfter.current = null;
    if (awaiting) {
      awaitedAfter.current ??= { chatId: activeId, lastId: last?.id ?? null };
      return;
    }
    const waited = awaitedAfter.current;
    awaitedAfter.current = null;
    if (waited && last?.role === 'assistant' && last.id !== waited.lastId) AccessibilityInfo.announceForAccessibility(plainText(phoneText(last.text)));
  }, [awaiting, latest, activeId]);

  // What stands at the end: older messages that are loaded above do not change it.
  const newest = [rows[rows.length - 1]?.key, draft?.id, outgoing?.phase, finished?.reply].join('|');
  const written = outgoing && outgoing.chatId === activeId ? `${outgoing.clientKey} ${outgoing.startedAt}` : undefined;

  function ask(question: string) {
    const text = question.trim();
    if (!text || busy || !online || unavailable || readOnly) return;
    if (text === draftText.trim()) setDraftText('');
    send({ text, page });
  }

  /** Why the pages could not be sent, or null once they are on their way. */
  function sendPaper(photos: LocalPhoto[], note: string): string | null {
    if (!online) return PHOTO_WORDS.offline;
    return !busy && sendPhotos({ photos, note, page: takesRecords ? page : undefined }) ? null : PHOTO_WORDS.busy;
  }

  /** The key of a turn sent from this phone is known; without it the question goes back in the box. */
  function tryAgain(turnId: string | null) {
    const question = messages.find((m) => m.role === 'user' && m.turnId === turnId);
    if (!turnId || !question) return;
    const clientKey = keys[turnId];
    const photos = sentPhotos[turnId];
    // It stays about what it was asked about.
    const askedOn = pagesOfTurns[turnId];
    if (photos && clientKey) sendPhotos({ photos, note: question.text === photoTurnText('', photos) ? '' : question.text, page: askedOn, retry: { turnId, clientKey } });
    else if (question.kind === 'attachment') showToast(CHAT_WORDS.photoAgain, 'info', 4000);
    else if (clientKey) send({ text: question.text, page: askedOn, retry: { turnId, clientKey } });
    else setDraftText(question.text);
  }

  function retryAction(turnId: string | null, isLast: boolean) {
    if (!turnId || readOnly || limitReached || unavailable || busy || !online) return null;
    const question = messages.find((m) => m.role === 'user' && m.turnId === turnId);
    if (question?.kind === 'attachment' && !(keys[turnId] && sentPhotos[turnId])) return <Muted style={styles.small}>{CHAT_WORDS.photoAgain}</Muted>;
    if (keys[turnId]) return <Action label={CHAT_WORDS.tryAgain} onPress={() => tryAgain(turnId)} />;
    return isLast ? <Action label={CHAT_WORDS.askAgain} accessibilityLabel={CHAT_WORDS.askAgainLabel} onPress={() => tryAgain(turnId)} /> : null;
  }

  async function loadOlder() {
    if (!activeId || !olderCursor || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const before = await fetchOlderMessages(activeId, olderCursor);
      setOlder((now) => addOlder(now, activeId, before, latest));
    } catch (err) {
      if (codeOf(err) === 'INVALID_CURSOR') {
        setOlder(null);
        void chat.refetch();
      } else {
        showToast(getApiErrorMessage(err, CHAT_WORDS.olderFailed), 'error', 4000);
      }
    } finally {
      setLoadingOlder(false);
    }
  }

  async function continueHere() {
    if (!activeId) return;
    try {
      const next = await carryOn.mutateAsync(activeId);
      openChat(next.id);
    } catch (err) {
      showToast(getApiErrorMessage(err, CHAT_WORDS.continueFailed), 'error', 4000);
    }
  }

  function feedback(messageId: string, value: 'up' | 'down' | null, reason?: ReportReason) {
    if (!activeId) return;
    rate.mutate(
      { chatId: activeId, messageId, value, reason },
      {
        onSuccess: () => {
          if (reason) showToast(CHAT_WORDS.reportSent);
        },
        onError: (err) => showToast(getApiErrorMessage(err, CHAT_WORDS.notSaved), 'error'),
      },
    );
  }

  function renderRow(item: ChatRow, index: number) {
    if (item.kind === 'outgoing') {
      return (
        <View style={styles.turn}>
          <UserBubble text={item.outgoing.text} attachment={!!item.outgoing.photos} faded={item.outgoing.phase === 'failed'} />
          <OutgoingStatus outgoing={item.outgoing} online={online} onRetry={(limitReached && !item.outgoing.photos) || !online || planEnded ? undefined : resend} />
        </View>
      );
    }
    if (item.kind === 'status') {
      const { turnId } = item.outgoing;
      return <OutgoingStatus outgoing={item.outgoing} online={online} onRetry={turnId && !limitReached && online && !planEnded ? () => tryAgain(turnId) : undefined} />;
    }
    if (item.kind === 'waiting') return <Working online={online} />;
    if (item.kind === 'stale') {
      return (
        <View style={styles.after}>
          <Muted style={styles.small}>{CHAT_WORDS.noAnswer}</Muted>
          {retryAction(item.message.turnId, index === rows.length - 1)}
        </View>
      );
    }
    const message: ChatMessage = item.message;
    const again = message.role === 'assistant' && message.outcome === 'failed' ? retryAction(message.turnId, index === rows.length - 1) : null;
    return (
      <View style={styles.turn}>
        <MessageRow
          message={message}
          readOnly={readOnly || planEnded}
          onRate={(value) => feedback(message.id, message.feedback?.value === value ? null : value)}
          onReport={() => setReporting(message.id)}
          onOpenPhotos={(pages, at) => setViewer({ pages, at })}
        />
        {again ? <View style={styles.after}>{again}</View> : null}
      </View>
    );
  }

  const mayAsk = !readOnly && !unavailable;
  const suggested = about && mayAsk && !draft && !draftText && !limitReached ? suggestionsFor(about.kind, (permission) => hasPermission(user, permission), (module) => modules?.[module]?.usable !== false) : [];

  const supportButton = support.data?.available ? <Button label={CHAT_WORDS.support} icon="chatbubbles-outline" variant="secondary" onPress={() => router.push('/support' as Href)} /> : null;

  if (switchedOff) {
    return (
      <Screen>
        <Stack.Screen options={{ title: CHAT_WORDS.title, headerRight: () => null }} />
        <Card>
          <Text style={styles.body}>{CHAT_WORDS.off}</Text>
        </Card>
        {supportButton}
      </Screen>
    );
  }

  const header = (
    <View style={styles.intro}>
      {unavailable ? (
        <Card style={styles.notice}>
          <Text style={styles.noticeText}>{planEnded ? READ_ONLY_MESSAGE : CHAT_WORDS.notSetUp}</Text>
        </Card>
      ) : null}
      {loading ? (
        <View style={styles.loading}>
          <ActivityIndicator color={colors.primary} />
          <Muted>{CHAT_WORDS.loading}</Muted>
        </View>
      ) : null}
      {activeId && chat.isError && !gone && !detail ? (
        <View style={styles.intro}>
          <Text style={styles.error} accessibilityRole="alert">
            {getApiErrorMessage(chat.error, CHAT_WORDS.loadFailed)}
          </Text>
          <Button label={CHAT_WORDS.tryAgain} variant="secondary" onPress={() => void chat.refetch()} />
        </View>
      ) : null}
      {olderCursor ? <Button label={CHAT_WORDS.older} variant="ghost" size="sm" loading={loadingOlder} disabled={!online} onPress={() => void loadOlder()} /> : null}
      {!loading && !activeId && !outgoing ? (
        <>
          <Muted>{CHAT_WORDS.intro}</Muted>
          {readsPhotos ? <Muted>{CHAT_WORDS.photoIntro}</Muted> : null}
          {status.data?.readsDocuments === false && !photosOff && !unavailable ? <Muted>{CHAT_WORDS.photosPaused}</Muted> : null}
          {unavailable || about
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

  const footer =
    draft && activeId ? (
      <DraftCard
        key={draft.id}
        draft={draft}
        chatId={activeId}
        disabled={!online || busy}
        listsOff={listsOff}
        onReview={() => router.push({ pathname: '/assistant-review', params: { chatId: activeId, draftId: draft.id } } as unknown as Href)}
        onSeePhoto={draftPages.length ? () => setViewer({ pages: draftPages, at: 0 }) : undefined}
      />
    ) : finished ? (
      <View style={styles.finished}>
        <ReplyText text={finished.reply} />
        {finished.record ? <DraftDone record={finished.record} /> : null}
      </View>
    ) : undefined;

  return (
    <Screen style={styles.screen}>
      <Stack.Screen
        options={{
          title: CHAT_WORDS.title,
          headerRight: () => (
            <View style={styles.headerActions}>
              {usage.data ? <AllowanceRing usage={usage.data} /> : null}
              {support.data?.available ? <IconButton icon="help-buoy-outline" variant="plain" accessibilityLabel={CHAT_WORDS.supportMenu} onPress={() => router.push('/support' as Href)} /> : null}
              <IconButton icon="time-outline" variant="plain" accessibilityLabel={CHAT_WORDS.chats} onPress={() => router.push('/assistant-chats' as Href)} />
              <IconButton icon="create-outline" variant="plain" accessibilityLabel={CHAT_WORDS.newChat} onPress={() => openChat(null)} />
            </View>
          ),
        }}
      />
      <KeyboardAvoider resetKey={!!reporting || addingPhotos || scanning || !!viewer}>
        {about && mayAsk ? <AboutChip about={about} onOff={() => askFrom(null, null)} /> : null}
        <Thread rows={rows} rowId={(row) => row.key} renderRow={renderRow} talk={activeId ?? ''} newest={newest} written={written} header={header} footer={footer} growsUp />
        {elsewhere ? (
          <View style={styles.waiting}>
            <View style={styles.flex}>
              <Text style={styles.waitingText}>{CHAT_WORDS.waiting(`${draftName(elsewhere.type)} #${elsewhere.taskNumber}`)}</Text>
              {elsewhere.chatId === null ? <Muted style={styles.small}>{CHAT_WORDS.waitingElsewhere}</Muted> : null}
            </View>
            {elsewhere.chatId !== null ? <Button label={CHAT_WORDS.waitingOpen} size="sm" fullWidth={false} onPress={() => openChat(elsewhere.chatId)} /> : null}
          </View>
        ) : null}
        {usage.data && limitReached ? (
          <View style={styles.limit}>
            <Text style={styles.limitText} accessibilityRole="alert">
              {limitReachedWords(usage.data)}
            </Text>
            {support.data?.available ? <Action label={CHAT_WORDS.support} onPress={() => router.push('/support' as Href)} /> : null}
          </View>
        ) : null}
        {busyElsewhere ? <Muted style={styles.busyLine}>{CHAT_WORDS.busyElsewhere}</Muted> : null}
        {readOnly ? (
          <View style={styles.readOnly}>
            <Muted style={styles.small}>{CHAT_WORDS.whatsappNote}</Muted>
            {planEnded ? null : <Button label={CHAT_WORDS.continueHere} onPress={() => void continueHere()} loading={carryOn.isPending} disabled={!online} />}
          </View>
        ) : (
          <>
            {suggested.length > 0 ? <Suggestions texts={suggested} disabled={busy || !online} onAsk={ask} /> : null}
            <View style={styles.composer}>
              {readsPhotos ? (
                <Pressable
                  onPress={() => setAddingPhotos(true)}
                  disabled={busy || !online || limitReached}
                  style={({ pressed }) => [styles.sideButton, pressed && styles.pressed, (busy || !online || limitReached) && styles.disabled]}
                  accessibilityRole="button"
                  accessibilityLabel={CHAT_WORDS.camera}
                  accessibilityState={{ disabled: busy || !online || limitReached }}
                >
                  <Ionicons name="camera-outline" size={22} color={colors.primaryText} />
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => setScanning(true)}
                disabled={unavailable}
                style={({ pressed }) => [styles.sideButton, pressed && styles.pressed, unavailable && styles.disabled]}
                accessibilityRole="button"
                accessibilityLabel={CHAT_WORDS.scan}
                accessibilityState={{ disabled: unavailable }}
              >
                <Ionicons name="barcode-outline" size={22} color={colors.primaryText} />
              </Pressable>
              <TextInput
                value={draftText}
                onChangeText={setDraftText}
                placeholder={unavailable ? CHAT_WORDS.placeholderOff : about ? ASK_WORDS.placeholder(about.what) : CHAT_WORDS.placeholder}
                placeholderTextColor={colors.muted}
                editable={!unavailable}
                multiline
                maxLength={QUESTION_MAX}
                style={styles.input}
                accessibilityLabel={CHAT_WORDS.inputLabel}
              />
              <Pressable
                onPress={() => ask(draftText)}
                disabled={!canSend}
                style={({ pressed }) => [styles.sendButton, pressed && styles.pressedPrimary, !canSend && styles.disabled]}
                accessibilityRole="button"
                accessibilityLabel={CHAT_WORDS.send}
                accessibilityState={{ disabled: !canSend, busy }}
              >
                <Ionicons name="send" size={18} color={colors.onPrimary} />
              </Pressable>
            </View>
            <Text style={styles.footnote}>{CHAT_WORDS.footnote}</Text>
          </>
        )}
      </KeyboardAvoider>
      <SelectSheet
        visible={!!reporting}
        title={CHAT_WORDS.reportTitle}
        options={REPORT_REASONS}
        value=""
        onSelect={(reason) => {
          if (reporting) feedback(reporting, 'down', reason as ReportReason);
        }}
        onClose={() => setReporting(null)}
      />
      {/* Pages picked in one workspace are not carried to another. */}
      <PhotoSheet key={companyId} visible={addingPhotos} onClose={() => setAddingPhotos(false)} onSend={sendPaper} />
      <BarcodeScanner
        visible={scanning}
        title={CHAT_WORDS.scanTitle}
        onClose={() => setScanning(false)}
        onScanned={(code) => {
          const typed = useAssistantStore.getState().draftText.trim();
          setDraftText(`${typed ? `${typed} ` : ''}${code}`.slice(0, QUESTION_MAX));
        }}
      />
      <PhotoViewer pages={viewer?.pages ?? []} start={viewer?.at ?? null} onClose={() => setViewer(null)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  screen: { padding: 0 },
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
  finished: { gap: spacing.xs, marginTop: spacing.sm, padding: spacing.md, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.cardAlt },
  waiting: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.base, paddingVertical: spacing.sm, backgroundColor: colors.primaryLight },
  waitingText: { color: colors.text, fontSize: typography.size.sm, fontWeight: typography.weight.semibold },
  limit: { backgroundColor: colors.warningLight, paddingHorizontal: spacing.base, paddingVertical: spacing.sm, gap: spacing.xs, alignItems: 'flex-start' },
  limitText: { color: colors.text, fontSize: typography.size.sm },
  readOnly: { gap: spacing.sm, padding: spacing.base, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.card },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm, paddingHorizontal: spacing.base, paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.card },
  sideButton: { width: 44, height: 48, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  input: { flex: 1, minHeight: 48, maxHeight: 120, borderWidth: 1, borderColor: colors.fieldBorder, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, color: colors.text, fontSize: typography.size.base, backgroundColor: colors.bg },
  sendButton: { width: 48, height: 48, borderRadius: radius.md, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  pressed: { backgroundColor: colors.pressed },
  pressedPrimary: { backgroundColor: colors.primaryDark },
  disabled: { opacity: 0.5 },
  footnote: { fontSize: typography.size.xs, color: colors.muted, textAlign: 'center', paddingVertical: spacing.xs, backgroundColor: colors.card },
});
