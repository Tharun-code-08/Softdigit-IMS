import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, Stack, useFocusEffect, type Href } from 'expo-router';
import { AboutChip, Suggestions } from '@/components/assistant/AboutRecord';
import { AllowanceRing } from '@/components/assistant/AllowanceRing';
import { DraftCard } from '@/components/assistant/DraftCard';
import { DraftDone } from '@/components/assistant/DraftDone';
import { Action, MessageRow, UserBubble } from '@/components/assistant/MessageRow';
import { PaperRow } from '@/components/assistant/PaperRow';
import { PhotoSheet, type PaperHandedOver } from '@/components/assistant/PhotoSheet';
import { PhotoViewer } from '@/components/assistant/ReadingPhotos';
import { ReplyText } from '@/components/assistant/ReplyText';
import { Answering, OutgoingStatus, ReadingPaper, type Stopping } from '@/components/assistant/TurnStatus';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { chooseAction } from '@/components/ConfirmSheet';
import { Thread } from '@/components/kit/Thread';
import { SelectSheet } from '@/components/SelectSheet';
import { showToast } from '@/components/Toast';
import { Button, Card, IconButton, KeyboardAvoider, Muted, Screen } from '@/components/ui';
import { fetchOlderMessages, useAssistantChat, useAssistantChats, useAssistantStatus, useAssistantUsage, useContinueChat, useRateReply, useSendQuestion, useStopQuestion } from '@/hooks/use-assistant';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { usePapers } from '@/hooks/use-papers';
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
import { chatRows, findSent, hasLivePending, hasNewReply, nextStaleAt, stoppedWithNothing, type ChatRow } from '@/lib/assistant-turn';
import { ASK_WORDS, CHAT_WORDS, PAPER_WORDS } from '@/lib/assistant-words';
import { addOlder, withOlder, type Older } from '@/lib/chat-list';
import { photoLimits, readingPages, type LocalPhoto, type ReadingPage } from '@/lib/chat-photos';
import { useIsOnline } from '@/lib/network';
import { holdOf, isBeingRead, isUnsent, standOf } from '@/lib/paper-box';
import { hasPermission } from '@/lib/permissions';
import { keepPaper, removePapers, sendPaperNow, sendPapers } from '@/lib/send-papers';
import { useAssistantStore } from '@/store/assistantStore';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme';

const statusOf = (err: unknown) => (err as { response?: { status?: number } } | null)?.response?.status;
const codeOf = (err: unknown) => (err as { response?: { data?: { error?: { code?: string } } } } | null)?.response?.data?.error?.code;

/**
 * Ask AI on the phone: the same saved chats as the website, as the signed-in user. It answers from the company's data
 * and drafts changes; nothing changes until Approve. A question is answered even if the phone goes away, so a lost
 * request is looked up again rather than shown as an error. A paper can be photographed, also without a signal, and its
 * lines checked before approving: it is kept on the phone and sent from there (lib/send-papers). A WhatsApp chat is read here and carried on in a new app chat. It is opened with `openAskAi`
 * (lib/open-ask-ai), which says what the person was looking at: the questions carry it along.
 */
export default function AssistantScreen() {
  const takesRecords = useServerCan('ask-about-records');
  const readsLater = useServerCan('paper-jobs');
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
  const sending = useAssistantStore((s) => s.sending);
  const stopping = useAssistantStore((s) => s.stopping);
  const endStop = useAssistantStore((s) => s.endStop);
  const finished = useAssistantStore((s) => (s.activeId ? s.finished[s.activeId] : undefined));
  const setDraftText = useAssistantStore((s) => s.setDraftText);
  const openChat = useAssistantStore((s) => s.openChat);

  const usage = useAssistantUsage(ready);
  const chats = useAssistantChats(ready);
  const chat = useAssistantChat(activeId, ready);
  const { send, resend } = useSendQuestion();
  const stopQuestion = useStopQuestion();
  const papers = usePapers();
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
  // While a paper is read something can be asked: it is answered after the paper. An older server would only say that it is busy.
  const questionOpen = readsLater ? hasLivePending(latest.filter(({ kind }) => kind !== 'attachment'), Date.now()) : answering;
  // Two that both start a new chat would make two of them.
  const paperGoes = sending !== null && (!readsLater || (activeId === null && sending.chatId === null));
  // Nothing is sent into a chat that has not loaded: its messages are how a lost question is told from an old one.
  const busy = loading || (!!activeId && !detail) || questionOpen || paperGoes || (!!outgoing && outgoing.phase !== 'failed');
  const canSend = !!draftText.trim() && !busy && online && !unavailable;
  // Without an answer, such as with no signal, a paper can be photographed all the same: it is asked again before it goes.
  const readsPhotos = (status.data ? status.data.readsDocuments === true : status.isError) && !photosOff && !unavailable;
  const limits = photoLimits(status.data?.photos);
  /** A question asked in another chat is still being answered. */
  const busyElsewhere = !!outgoing && outgoing.phase !== 'failed' && outgoing.chatId !== activeId;

  // The one draft that waits, when it is not the one on screen.
  const waiting = (activeId ? detail?.waitingDraft : chats.data?.waitingDraft) ?? null;
  const elsewhere = waiting && waiting.id !== draft?.id && (waiting.chatId === null || waiting.chatId !== activeId) ? waiting : null;
  const hold = holdOf({ isOff: switchedOff || photosOff || status.data?.readsDocuments === false, hasEnded: planEnded, isUsedUp: limitReached });
  const isPaperRead = papers.some((paper) => isBeingRead(paper, Date.now()));
  /** The draft that the sending goes by: it has the list of the chats read before each paper. */
  const paperDraft = (chats.data ? chats.data.waitingDraft : waiting) ?? null;
  /**
   * Shown in whichever chat is open: what is not sent yet, as one for a new chat would be found in none, and what has gone to another chat. What has
   * arrived in this one is among its messages.
   */
  const paperCards = papers.filter((paper) => isUnsent(paper) || (paper.key === sending?.key ? !latest.some(({ turnId }) => turnId === paper.turnId) : paper.chatId !== activeId));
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
    // One that waits its turn is asked again, whatever the chat says by now.
    if (!saved || outgoing.phase === 'queued' || (saved.outcome === 'pending' && outgoing.phase !== 'failed')) return;
    if (saved.turnId) store.rememberKey(saved.turnId, outgoing.clientKey, outgoing.page);
    store.setOutgoing(null);
  }, [latest, outgoing, activeId]);

  // A question that was stopped while nobody waited for its reply any more, such as after a lost connection.
  useEffect(() => {
    // On its way again, the chat can still show how it ended before.
    if (!stopping || (outgoing?.clientKey === stopping.clientKey && outgoing.phase !== 'failed')) return;
    const turn = latest.find(({ turnId }) => turnId !== null && keys[turnId] === stopping.clientKey);
    const isBare = turn?.turnId ? stoppedWithNothing(latest, turn.turnId) : null;
    if (isBare !== null) endStop(stopping.clientKey, isBare);
  }, [latest, outgoing, stopping, keys, endStop]);

  // The chat shows that a paper is read: its pages go, and the next one is sent.
  const hasReadPaper = papers.some(({ state, turnId }) => state === 'reading' && latest.some((message) => message.role === 'user' && message.turnId === turnId && message.outcome !== 'pending'));
  useEffect(() => {
    if (hasReadPaper) void sendPapers().catch(() => undefined);
  }, [hasReadPaper]);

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
  const newest = [rows[rows.length - 1]?.key, draft?.id, outgoing?.phase, finished?.reply, paperCards.map(({ key }) => key)].join('|');
  const written = outgoing && outgoing.chatId === activeId ? `${outgoing.clientKey} ${outgoing.startedAt}` : undefined;

  function ask(question: string) {
    const text = question.trim();
    if (!text || busy || !online || unavailable || readOnly) return;
    if (text === draftText.trim()) setDraftText('');
    send({ text, page });
  }

  /** Keeps a paper on the phone, and sends it from there. A draft that waits would go with the new one, so that is asked first. */
  async function handOverPaper(photos: LocalPhoto[], note: string): Promise<PaperHandedOver> {
    if (paperDraft) {
      const { id, taskNumber, chatId } = paperDraft;
      const chosen = await chooseAction<'open' | 'read' | 'stay'>({
        title: PAPER_WORDS.draftTitle(taskNumber),
        message: PAPER_WORDS.draftMessage,
        icon: 'document-text-outline',
        choices: [
          ...(chatId === null ? [] : [{ value: 'open' as const, label: PAPER_WORDS.openDraft }]),
          { value: 'read', label: PAPER_WORDS.readAnyway },
          { value: 'stay', label: PAPER_WORDS.stay },
        ],
      });
      if (chosen === 'open') {
        setAddingPhotos(false);
        openChat(chatId);
      }
      if (chosen !== 'read') return { isKept: false, problem: null };
      return keep(photos, note, id);
    }
    return keep(photos, note);
  }

  async function keep(photos: LocalPhoto[], note: string, over?: string): Promise<PaperHandedOver> {
    try {
      await keepPaper({ photos, note, chatId: activeId, page, over });
    } catch (err) {
      return { isKept: false, problem: getApiErrorMessage(err, PAPER_WORDS.notKept) };
    }
    if (online) void sendPapers().catch(() => undefined);
    else showToast(PAPER_WORDS.kept, 'info', 4000);
    return { isKept: true };
  }

  /** The person has pressed a button for it, so they hear why it did not go. */
  async function sendPaper(key: string, over?: string) {
    try {
      await sendPaperNow(key, { over });
    } catch (err) {
      showToast(getApiErrorMessage(err, PAPER_WORDS.notNow), 'info', 4000);
    }
  }

  /** The key of a turn sent from this phone is known; without it the question goes back in the box. */
  function tryAgain(turnId: string | null) {
    const question = messages.find((m) => m.role === 'user' && m.turnId === turnId);
    if (!turnId || !question) return;
    const clientKey = keys[turnId];
    // It stays about what it was asked about.
    if (clientKey) send({ text: question.text, page: pagesOfTurns[turnId], retry: { turnId, clientKey } });
    else setDraftText(question.text);
  }

  function retryAction(turnId: string | null, isLast: boolean) {
    if (!turnId || readOnly || limitReached || unavailable || busy || !online) return null;
    const question = messages.find((m) => m.role === 'user' && m.turnId === turnId);
    if (question?.kind === 'attachment') {
      const paper = papers.find((one) => one.turnId === turnId);
      if (!paper) return <Muted style={styles.small}>{CHAT_WORDS.photoAgain}</Muted>;
      // Back in line it stands below, with what it waits for.
      return isUnsent(paper) ? null : <Action label={CHAT_WORDS.tryAgain} onPress={() => void sendPaper(paper.key)} />;
    }
    if (keys[turnId]) return <Action label={CHAT_WORDS.tryAgain} onPress={() => tryAgain(turnId)} />;
    return isLast ? <Action label={CHAT_WORDS.askAgain} accessibilityLabel={CHAT_WORDS.askAgainLabel} onPress={() => tryAgain(turnId)} /> : null;
  }

  /** A question that was stopped goes back into the box, and so gets a new key. What is typed there stays. */
  function askAgain(turnId: string | null) {
    const question = messages.find((m) => m.role === 'user' && m.turnId === turnId);
    if (!question || question.kind === 'attachment' || readOnly || unavailable || draftText.trim()) return null;
    return <Action label={CHAT_WORDS.askAgain} accessibilityLabel={CHAT_WORDS.askAgainLabel} onPress={() => setDraftText(question.text)} />;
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

  const stoppingOf = (clientKey: string, text: string): Stopping => ({ isAsked: stopping?.clientKey === clientKey, onStop: () => void stopQuestion({ clientKey, text }) });

  /** A message of the chat that is being answered. Its steps, and the way to stop it, only with its key. */
  function renderWaiting({ kind, turnId, id, text }: ChatMessage) {
    if (kind === 'attachment') {
      const paper = papers.find((one) => one.turnId === turnId);
      return <ReadingPaper clientKey={paper?.key ?? null} since={paper?.readingSince} online={online} />;
    }
    const own = outgoing && findSent(latest, outgoing)?.id === id ? outgoing : null;
    const clientKey = own?.clientKey ?? (turnId ? keys[turnId] : undefined) ?? null;
    return <Answering clientKey={clientKey} since={own?.startedAt} online={online} stopping={clientKey === null ? undefined : stoppingOf(clientKey, text)} />;
  }

  function renderRow(item: ChatRow, index: number) {
    if (item.kind === 'outgoing') {
      const { clientKey, text, phase } = item.outgoing;
      return (
        <View style={styles.turn}>
          <UserBubble text={text} faded={phase === 'failed'} />
          <OutgoingStatus outgoing={item.outgoing} online={online} isPaperRead={isPaperRead} stopping={stoppingOf(clientKey, text)} onRetry={limitReached || !online || planEnded ? undefined : resend} />
        </View>
      );
    }
    if (item.kind === 'status') {
      const { turnId, clientKey, text } = item.outgoing;
      return <OutgoingStatus outgoing={item.outgoing} online={online} isPaperRead={isPaperRead} stopping={stoppingOf(clientKey, text)} onRetry={turnId && !limitReached && online && !planEnded ? () => tryAgain(turnId) : undefined} />;
    }
    if (item.kind === 'waiting') return renderWaiting(item.message);
    if (item.kind === 'stale') {
      return (
        <View style={styles.after}>
          <Muted style={styles.small}>{CHAT_WORDS.noAnswer}</Muted>
          {retryAction(item.message.turnId, index === rows.length - 1)}
        </View>
      );
    }
    const message: ChatMessage = item.message;
    const again = message.role !== 'assistant' ? null : message.outcome === 'failed' ? retryAction(message.turnId, index === rows.length - 1) : message.outcome === 'stopped' ? askAgain(message.turnId) : null;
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

  const paperRows = paperCards.map((paper) => (
    <PaperRow
      key={paper.key}
      paper={paper}
      stand={standOf(paper, { now: Date.now(), isSending: sending?.key === paper.key, hold, draftId: paperDraft?.id ?? null, isAnotherRead: isPaperRead || (sending !== null && sending.key !== paper.key) })}
      sending={sending}
      readsLater={readsLater}
      draft={paperDraft}
      online={online}
      onSend={(over) => void sendPaper(paper.key, over)}
      onOpenChat={openChat}
      onDelete={() => void removePapers(({ key }) => key === paper.key).catch(() => showToast(CHAT_WORDS.notSaved, 'error'))}
    />
  ));

  if (switchedOff) {
    return (
      <Screen>
        <Stack.Screen options={{ title: CHAT_WORDS.title, headerRight: () => null }} />
        <Card>
          <Text style={styles.body}>{CHAT_WORDS.off}</Text>
        </Card>
        {supportButton}
        {paperRows.length > 0 ? <ScrollView contentContainerStyle={styles.papers}>{paperRows}</ScrollView> : null}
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

  const decision =
    draft && activeId ? (
      <DraftCard
        key={draft.id}
        draft={draft}
        chatId={activeId}
        disabled={!online || busy || answering}
        listsOff={listsOff}
        onReview={() => router.push({ pathname: '/assistant-review', params: { chatId: activeId, draftId: draft.id } } as unknown as Href)}
        onSeePhoto={draftPages.length ? () => setViewer({ pages: draftPages, at: 0 }) : undefined}
      />
    ) : finished ? (
      <View style={styles.finished}>
        <ReplyText text={finished.reply} />
        {finished.record ? <DraftDone record={finished.record} /> : null}
      </View>
    ) : null;
  const footer =
    decision || paperRows.length > 0 ? (
      <View style={styles.papers}>
        {decision}
        {paperRows}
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
                  disabled={limitReached}
                  style={({ pressed }) => [styles.sideButton, pressed && styles.pressed, limitReached && styles.disabled]}
                  accessibilityRole="button"
                  accessibilityLabel={CHAT_WORDS.camera}
                  accessibilityState={{ disabled: limitReached }}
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
      <PhotoSheet key={companyId} visible={addingPhotos} limits={limits} onClose={() => setAddingPhotos(false)} onSend={handOverPaper} />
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
  papers: { gap: spacing.sm },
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
