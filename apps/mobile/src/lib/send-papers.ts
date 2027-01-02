/**
 * The phone's side of lib/paper-box: keeps the papers that were photographed for Ask AI, and sends them, one at a time. Nothing else sends a paper. It
 * runs whenever anything that waits is sent (hooks/use-waiting-work), and right after something has changed for a paper.
 *
 * Before a paper is sent a second time the server is asked by its key what became of the first time. Where it may say "it waits to be read"
 * (`paper-jobs`) that is the end of the sending, and the chat shows the rest; an older server answers once it has read it.
 */
import { api } from '@/api/client';
import { fetchMobileConfig, mobileConfigKey, type MobileConfig } from '@/hooks/use-mobile-config';
import { assistantKeys, fetchChat, fetchChats, fetchProgress, fetchStatus, fetchUsage, STATUS_MS, USAGE_MS, type TurnPlace } from '@/lib/assistant-read';
import type { ChatDetail, ChatMessage, PaperReply } from '@/lib/assistant';
import { classifySendError, isLivePending, mergeTurn, POLL_MS } from '@/lib/assistant-turn';
import { PAPER_WORDS } from '@/lib/assistant-words';
import { whenConfirmed } from '@/lib/auth/confirmed';
import { PHOTO_TIMEOUT_MS, type LocalPhoto } from '@/lib/chat-photos';
import { unwrapData } from '@/lib/envelope';
import { describeError, NotSentError } from '@/lib/errors';
import { inShop } from '@/lib/in-shop';
import { isOnline } from '@/lib/network';
import { afterTurn, holdOf, isBeingRead, isOld, isToLookUp, isUnsent, LONGEST_READING_MS, nextPaper, ownerOf, PaperBox, personOf, type Paper } from '@/lib/paper-box';
import { dropPhotos, isWhole, pagesOf, paperFiles, removeScans } from '@/lib/paper-files';
import { isSwitchedOff, parsePhoneOff } from '@/lib/phone-switches';
import { worksOnlyForHr } from '@/lib/hr/who';
import { isReadOnlyPlan } from '@/lib/plan-facts';
import { queryClient } from '@/lib/query-client';
import { waitingKeys } from '@/lib/query-keys';
import { workStorage } from '@/lib/room';
import { newSaveKey } from '@/lib/save-key';
import { serverCan } from '@/lib/server-can';
import { tellRefusal } from '@/lib/waiting-news';
import { shopHeader } from '@/lib/working-shop';
import { useAppGateStore } from '@/store/appGateStore';
import { useAssistantStore } from '@/store/assistantStore';
import { useAuthStore, type AuthUser } from '@/store/authStore';
import { currentChoice } from '@/store/workingShopStore';

/** An upload is given up when nothing of it has moved for so long. How long all of it takes does not matter: a slow network is no reason to begin anew. */
const STANDS_STILL_MS = 60_000;
/** So often one is sent again at once when no answer came. After that it waits for the next round. */
const MOST_RESENDS = 2;
/** So often it is sent to a server that is in trouble, before the person has to say that it goes on. */
const MOST_TRIES = 3;

export const paperBox = new PaperBox(workStorage, 'ai-papers-v1', paperFiles, () => void queryClient.invalidateQueries({ queryKey: waitingKeys.all }));

type Here = { user: AuthUser; companyId: string; owner: string };
function signedIn(): Here | null {
  const user = useAuthStore.getState().user;
  return user?.companyId ? { user, companyId: user.companyId, owner: ownerOf(user.id, user.companyId) } : null;
}
const isOpen = (owner: string): boolean => signedIn()?.owner === owner;
const papersOf = async (owner: string): Promise<Paper[]> => (await paperBox.list()).filter((paper) => paper.owner === owner);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The papers of this person in the company that is open, whatever became of them. */
export async function papersHere(): Promise<Paper[]> {
  const here = signedIn();
  return here ? papersOf(here.owner) : [];
}

/** As the app starts. */
export async function tidyPapers(): Promise<void> {
  removeScans();
  const here = signedIn();
  // Who works only for HR has no chat to be asked in, so nothing counts as asked.
  await paperBox.tidy(Date.now(), here && !worksOnlyForHr(here.user) ? here.owner : null).catch(() => undefined);
}

export type NewPaper = Pick<Paper, 'chatId' | 'page' | 'over'> & { photos: readonly LocalPhoto[]; note: string; /** Of a page that knows its paper before it is handed over: a second time changes nothing. */ key?: string };
/** Writes a paper to the phone. What was picked goes once that is done, and stays when it throws. `sendPapers` sends it. */
export async function keepPaper({ photos, note, chatId, page, over, key = newSaveKey() }: NewPaper): Promise<void> {
  const here = signedIn();
  if (!here) throw new NotSentError('Sign in again.');
  const { user, companyId, owner } = here;
  await paperBox.add(
    {
      key, owner, companyId, chatId, note: note.trim(), takenAt: Date.now(), state: 'waiting',
      shopId: shopHeader(user, currentChoice(user)),
      ...(page ? { page } : {}),
      ...(over ? { over } : {}),
    },
    photos,
  );
  dropPhotos(photos);
}

/** Puts a paper back in line because the person has said so: one that was refused or could not be read, and one that is a day old. `over`: it may take the place of this draft. */
export async function sendPaperNow(key: string, { over }: { over?: string } = {}): Promise<void> {
  const before = await paperBox.find(key);
  await paperBox.set(key, { state: 'waiting', isWanted: true, askedSince: undefined, problem: undefined, tries: undefined, ...(before?.state === 'failed' ? { isAgain: true } : {}), ...(over ? { over } : {}) });
  await sendPapers();
}

/** What the server is asked before a paper goes: whether it is read now, and which draft it would take the place of. */
type Facts = { config: MobileConfig; isHeld: boolean; draftId: string | null };
async function readFacts({ user, companyId }: Here): Promise<Facts> {
  const choice = currentChoice(user);
  const [config, status, usage, chats] = await Promise.all([
    queryClient.fetchQuery<MobileConfig>({ queryKey: mobileConfigKey(user, choice), queryFn: () => fetchMobileConfig(user, choice), staleTime: STATUS_MS, retry: false }),
    queryClient.fetchQuery({ queryKey: assistantKeys.status(companyId), queryFn: fetchStatus, staleTime: STATUS_MS, retry: false }),
    queryClient.fetchQuery({ queryKey: assistantKeys.usage(companyId), queryFn: fetchUsage, staleTime: USAGE_MS, retry: false }),
    // Each time: a draft can have been made on the website a moment ago.
    queryClient.fetchQuery({ queryKey: assistantKeys.chats(companyId), queryFn: fetchChats, staleTime: 0, retry: false }),
  ]);
  const off = parsePhoneOff(config.phoneOff ?? useAppGateStore.getState().phoneOff);
  const hold = holdOf({
    isOff: isSwitchedOff(off, 'assistant-photos') || status.switchedOff === true || status.readsDocuments !== true,
    hasEnded: isReadOnlyPlan(config.plan),
    isUsedUp: usage.state === 'reached',
  });
  return { config, isHeld: hold !== null, draftId: chats.waitingDraft?.id ?? null };
}

/** What the chat, the list of chats and the allowance show is read again. */
function readChatAnew(companyId: string, chatId: string | null): void {
  for (const queryKey of [assistantKeys.chats(companyId), assistantKeys.usage(companyId), ...(chatId ? [assistantKeys.chat(companyId, chatId)] : [])]) void queryClient.invalidateQueries({ queryKey });
}

/** A notification about a chat has come: its answer is read, and the next paper can go. */
export function onChatNews(companyId: string | null, chatId: string): void {
  if (!companyId || signedIn()?.companyId !== companyId) return;
  readChatAnew(companyId, chatId);
  void sendPapers().catch(() => undefined);
}

/** The pages that go out now. */
let upload: { key: string; halt: AbortController } | null = null;
/** Takes papers off the phone. One that is on its way goes no further. */
export async function removePapers(match: (paper: Paper) => boolean): Promise<void> {
  await paperBox.removeWhere(match);
  const now = upload;
  if (now && !(await paperBox.find(now.key))) now.halt.abort();
}

/** A chat was deleted: the pages of its papers go with it. One that is not sent yet starts a new chat. */
export const forgetChat = (chatId: string): Promise<void> => paperBox.removeWhere((paper) => paper.chatId === chatId && !isUnsent(paper));

/** The turn of a paper is over, or it was not read. */
async function settle(paper: Paper, end: 'failed' | 'over', turn: Pick<TurnPlace, 'id' | 'chatId'>): Promise<void> {
  if (end === 'over') await paperBox.remove(paper.key);
  else await paperBox.set(paper.key, { state: 'failed', turnId: turn.id, chatId: turn.chatId, unanswered: undefined, isAgain: undefined, readingSince: undefined });
  if (isOpen(paper.owner)) useAssistantStore.getState().answered();
}

const startReading = (key: string, turn: Pick<TurnPlace, 'id' | 'chatId'>): Promise<void> =>
  paperBox.set(key, { state: 'reading', turnId: turn.id, chatId: turn.chatId, readingSince: Date.now(), unanswered: undefined, isAgain: undefined, problem: undefined, tries: undefined });

/** The chat that a paper has started becomes the open one, unless the person has opened another meanwhile. */
function openItsChat({ chatId }: Paper, now: string): void {
  const { activeId, openChat } = useAssistantStore.getState();
  if (activeId === chatId && chatId !== now) openChat(now);
}

/** The question of a turn as its chat has it now. Null when the chat is gone. */
async function questionIn(chatId: string, turnId: string): Promise<ChatMessage | null> {
  try {
    return (await fetchChat(chatId)).messages.find((message) => message.role === 'user' && message.turnId === turnId) ?? null;
  } catch (error) {
    if (describeError(error).status === 404) return null;
    throw error;
  }
}

/** Where the turn of a paper stands. Undefined: an older server that does not say, for one whose turn is not known. */
async function placeOf({ key, turnId, chatId, state }: Paper): Promise<TurnPlace | null | undefined> {
  const { turn } = await fetchProgress(key);
  if (turn !== undefined || state !== 'reading' || !turnId || !chatId) return turn;
  const question = await questionIn(chatId, turnId);
  return question && { id: turnId, chatId, outcome: question.outcome };
}

/** Asks the server what became of a paper that it can have already. Throws without an answer. `isJustSent`: the answer to it was lost a moment ago. */
async function lookUp(paper: Paper, isJustSent = false): Promise<void> {
  const { key, state, companyId, readingSince = 0 } = paper;
  const turn = await placeOf(paper);
  if (!isOpen(paper.owner)) return;
  if (!turn) {
    // Its chat was deleted, and the paper with it. One that only was on its way never arrived, and goes again.
    if (state === 'reading' && turn === null) await paperBox.remove(key);
    else if (turn === null) await paperBox.set(key, { unanswered: undefined });
    return;
  }
  const end = afterTurn(turn.outcome);
  // Later it can have been read a second time, and is not read a third time without a word of the person.
  if (end === 'failed' && paper.isAgain && isJustSent) return paperBox.set(key, { isAgain: undefined, unanswered: undefined });
  if (end !== 'reading') {
    await settle(paper, end, turn);
  } else if (state !== 'reading') {
    await startReading(key, turn);
  } else if (Date.now() - readingSince >= LONGEST_READING_MS) {
    // It can have waited for another question, and then its clock has started again. Else nobody reads it any more, and the chat offers to try again.
    const question = await questionIn(turn.chatId, turn.id);
    await paperBox.set(key, question && isLivePending(question, Date.now()) ? { readingSince: Date.now() } : { state: 'failed', readingSince: undefined });
  } else return;
  if (!isOpen(paper.owner)) return;
  openItsChat(paper, turn.chatId);
  readChatAnew(companyId, turn.chatId);
}

/** The pages in one request. Only what this server takes goes along. */
async function post(paper: Paper, config: MobileConfig): Promise<PaperReply> {
  const { key, chatId, note, page, pages, shopId } = paper;
  const form = new FormData();
  for (const { uri, name, type } of pagesOf(paper)) form.append('files', { uri, name, type } as unknown as Blob);
  form.append('clientKey', key);
  if (note) form.append('message', note);
  if (chatId) form.append('chatId', chatId);
  if (page && serverCan(config, 'ask-about-records')) form.append('page', page);
  if (serverCan(config, 'paper-jobs')) form.append('background', 'true');

  const { setSending, patchSending } = useAssistantStore.getState();
  const halt = new AbortController();
  const stopAfter = (ms: number) => setTimeout(() => halt.abort(), ms);
  let clock = stopAfter(STANDS_STILL_MS);
  upload = { key, halt };
  setSending({ key, chatId, sent: 0, total: pages.reduce((sum, { size }) => sum + size, 0), startedAt: Date.now() });
  try {
    const { data } = await api.post('/assistant/photos', form, {
      headers: { 'Content-Type': 'multipart/form-data', ...inShop(shopId) },
      // None for the whole of it.
      timeout: 0,
      signal: halt.signal,
      onUploadProgress: ({ loaded, total = 0 }) => {
        clearTimeout(clock);
        // Once all has gone, or when the phone does not know how much there is, the answer is waited for.
        clock = stopAfter(total > 0 && loaded < total ? STANDS_STILL_MS : PHOTO_TIMEOUT_MS);
        if (total > 0) patchSending(key, { sent: loaded, total });
      },
    });
    return unwrapData<PaperReply>(data);
  } finally {
    clearTimeout(clock);
    upload = null;
  }
}

/** The server has the paper: it waits there to be read, or it was read. */
async function taken(paper: Paper, answer: PaperReply): Promise<void> {
  const { key, owner, companyId } = paper;
  // Deleted meanwhile, at a sign-out.
  if (!(await paperBox.find(key))) return;
  if (signedIn()?.user.id !== personOf(paper)) return paperBox.remove(key);
  const turn = { id: answer.turnId, chatId: answer.chat.id };
  const isPending = answer.status === 'pending';
  if (isPending) await startReading(key, turn);
  else await settle(paper, ['ok', 'blocked', 'stopped'].includes(answer.status) || !answer.message ? 'over' : 'failed', turn);
  if (!isOpen(owner)) return;

  const queryKey = assistantKeys.chat(companyId, turn.chatId);
  // A reading that began before would bring the chat back without it.
  await queryClient.cancelQueries({ queryKey });
  if (!isOpen(owner)) return;
  queryClient.setQueryData<ChatDetail>(queryKey, (old) => mergeTurn(old, answer.chat, [answer.userMessage, answer.message], isPending ? undefined : answer.draft));
  openItsChat(paper, turn.chatId);
  readChatAnew(companyId, turn.chatId);
}

async function refuse(paper: Paper, problem: string): Promise<void> {
  await paperBox.set(paper.key, { state: 'refused', problem });
  // In front of the chat they see it there.
  if (isOpen(paper.owner) && useAssistantStore.getState().chatPage !== 'front') tellRefusal(PAPER_WORDS.refusedNews);
}

/** Sends one paper. Throws when nobody can say what became of it: it waits for the next round then. */
async function send(key: string, config: MobileConfig): Promise<void> {
  for (let resends = 0; ; ) {
    const paper = await paperBox.find(key);
    if (!paper || paper.state !== 'waiting' || !isOpen(paper.owner)) return;
    if (!isWhole(paper)) return refuse(paper, PAPER_WORDS.pagesGone);
    const neverArrived = () => (paper.unanswered ? Promise.resolve() : paperBox.set(key, { unanswered: undefined }));
    // Written before it leaves, for an app that is closed while it is on its way.
    await paperBox.set(key, { unanswered: true });
    // Another company can have been opened while that was written.
    if (!isOpen(paper.owner)) return neverArrived();
    try {
      return await taken(paper, await post(paper, config));
    } catch (error) {
      const failure = classifySendError(error);
      if (error instanceof NotSentError || failure.kind === 'rate_limited') {
        await neverArrived();
        throw error;
      }
      if (failure.kind === 'refused') {
        // Signed out, or too old a build: it says nothing about the paper.
        if (failure.status === 401 || failure.status === 426) {
          await neverArrived();
          throw error;
        }
        if (failure.code !== 'CHAT_NOT_FOUND') {
          await neverArrived();
          return refuse(paper, describeError(error).message);
        }
        // The chat was deleted meanwhile: it starts a new one. Without a chat of its own it was sent before, and has been deleted with that one.
        if (!paper.chatId) return paperBox.remove(key);
        await paperBox.set(key, { chatId: null, turnId: undefined, unanswered: undefined });
        continue;
      }
      if (!isOnline()) throw error;
      await sleep(POLL_MS);
      if (!isOpen(paper.owner)) return;
      const now = await paperBox.find(key);
      if (!now) return;
      await lookUp(now, true);
      const known = await paperBox.find(key);
      // The server has it.
      if (known?.state !== 'waiting') return;
      // An older one still reads it, and would save that it could not read the next one.
      if (failure.kind === 'busy') throw error;
      if (failure.status !== undefined) {
        const tries = (known.tries ?? 0) + 1;
        if (tries >= MOST_TRIES) return refuse(known, PAPER_WORDS.noAnswer);
        await paperBox.set(key, { tries });
        throw error;
      }
      if (resends >= MOST_RESENDS) throw error;
      resends += 1;
    } finally {
      useAssistantStore.getState().endSending(key);
    }
  }
}

async function round(): Promise<void> {
  // As the app opens, a role from before says nothing about what they may send now.
  await whenConfirmed();
  const here = signedIn();
  if (!here || worksOnlyForHr(here.user)) return;
  const papers = () => papersOf(here.owner);
  const first = await papers();
  // With nothing to do the server is not asked.
  if (!first.some((paper) => paper.state === 'reading' || paper.state === 'waiting')) return;
  if (!isOnline()) {
    if (first.some(isUnsent)) throw new NotSentError(PAPER_WORDS.offline);
    return;
  }
  for (const paper of first.filter(isToLookUp)) {
    try {
      await lookUp(paper);
    } catch (error) {
      // One that is being read is on the server in any case.
      if (paper.state !== 'reading') throw error;
    }
  }
  const tried = new Set<string>();
  for (;;) {
    const rows = await papers();
    if (!isOpen(here.owner) || rows.some((paper) => isBeingRead(paper, Date.now()))) return;
    if (!rows.some((paper) => paper.state === 'waiting' && !tried.has(paper.key) && !isOld(paper, Date.now()))) return;
    const { config, isHeld, draftId } = await readFacts(here);
    if (isHeld || !isOpen(here.owner)) return;
    // An older server answers one question of a person at a time, and would save that it could not read the paper.
    const { outgoing } = useAssistantStore.getState();
    if (outgoing && outgoing.phase !== 'failed' && !serverCan(config, 'paper-jobs')) return;
    const paper = nextPaper(rows, { now: Date.now(), draftId, tried });
    if (!paper) return;
    tried.add(paper.key);
    await send(paper.key, config);
  }
}

let running: Promise<void> | null = null;
let next: Promise<void> | null = null;
/**
 * Sends what waits in the company that is open, and asks what became of what is being read. One round at a time: whoever asks while one runs gets the one after
 * it. Throws when it is not known whether something was sent, for whoever has pressed a button.
 */
export function sendPapers(): Promise<void> {
  if (!running) {
    running = round().finally(() => {
      running = null;
    });
    return running;
  }
  next ??= running
    .catch(() => undefined)
    .then(() => {
      next = null;
      return sendPapers();
    });
  return next;
}
