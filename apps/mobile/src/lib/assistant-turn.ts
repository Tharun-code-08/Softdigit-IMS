/**
 * One question of a saved chat, from Send to a saved answer. The server answers a question once per key, so a lost
 * request is never an error here: the phone looks for the question in the saved chat, and sends it again only when the
 * server does not have it. Everything that touches the phone or the network is passed in, so this can be tested.
 */
import type { AssistantDraft, ChatDetail, ChatMessage, ChatSummary, ChatTurnReply } from '@/lib/assistant';

/** How long the app waits for one reply (and for an approval). */
export const SEND_TIMEOUT_MS = 150_000;
/** The server treats a question still pending after this long as dead, and lets it be asked again. */
export const STALE_TURN_MS = 10 * 60_000;
export const POLL_MS = 3_000;
/** When to say that the person may leave. */
export const LEAVE_HINT_MS = 30_000;
/** A longer wait than this is not sat out: the person is offered Try again. */
const MAX_AUTO_WAIT_MS = 90_000;
const DEFAULT_WAIT_MS = 20_000;
const MAX_RESENDS = 2;
/** While another question of the person is answered, or their paper is read, this one is asked again so often, and for so long. */
const BUSY_EVERY_MS = 10_000;
const BUSY_FOR_MS = 3 * 60_000;
/** How far the phone's clock may differ from the server's when looking for a chat that was just started. */
const CLOCK_SKEW_MS = 2 * 60_000;

export type Outgoing = {
  /** A random UUID: the same one is sent again, so a question is never answered (or charged) twice. */
  clientKey: string;
  chatId: string | null;
  text: string;
  page?: string;
  startedAt: number;
  /** Messages the chat already had, so this question is found again after a lost request. */
  knownIds: string[];
  /** Chats that existed before a question that starts a new one. */
  knownChatIds: string[];
  /** Set for Try again on a saved turn: it keeps its id. */
  turnId?: string;
  /** `queued`: the server answers something else of this person first. */
  phase: 'sending' | 'checking' | 'queued' | 'rate_limited' | 'failed';
  /** When the automatic retry goes, while `rate_limited`. */
  retryAt?: number;
  error?: string;
};

type HttpError = {
  code?: string;
  message?: string;
  response?: {
    status?: number;
    headers?: Record<string, unknown>;
    data?: { code?: string; message?: string; error?: { code?: string; message?: string; details?: { retry_after?: unknown; retryAfterSeconds?: unknown } } };
  };
};

export type SendError =
  /** This key is being answered right now. */
  | { kind: 'busy' }
  | { kind: 'rate_limited'; waitMs: number }
  /** No reply, or the server was in trouble: it may or may not have the question. */
  | { kind: 'lost'; status?: number }
  | { kind: 'refused'; status: number; message: string; code?: string };

/** The wait a 429 names, in milliseconds. */
export function retryAfterMs(err: unknown): number | null {
  const res = (err as HttpError)?.response;
  const named = [
    res?.headers?.['retry-after'],
    res?.headers?.['retry-after-global'],
    res?.headers?.['retry-after-auth'],
    res?.data?.error?.details?.retry_after,
    res?.data?.error?.details?.retryAfterSeconds,
  ]
    .map((value) => Number(value))
    .filter((seconds) => Number.isFinite(seconds) && seconds > 0);
  return named.length ? Math.ceil(Math.max(...named)) * 1000 : null;
}

export function classifySendError(err: unknown): SendError {
  const res = (err as HttpError)?.response;
  const status = res?.status;
  if (!status) return { kind: 'lost' };
  const code = res?.data?.error?.code ?? res?.data?.code;
  if (status === 409 && code === 'TURN_IN_PROGRESS') return { kind: 'busy' };
  if (status === 429) return { kind: 'rate_limited', waitMs: retryAfterMs(err) ?? DEFAULT_WAIT_MS };
  if (status === 408 || status >= 500) return { kind: 'lost', status };
  return { kind: 'refused', status, code, message: res?.data?.error?.message ?? res?.data?.message ?? 'That did not go through. Try again.' };
}

// What the server removes from a question before it stores it (assistant-guard.ts): change it there too.
const HIDDEN_CHARS =
  // The class lists combining and variation characters on purpose: they are what gets removed.
  // eslint-disable-next-line no-misleading-character-class
  /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0]|\udb40[\udc00-\udc7f]/g;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

/** A question as the server stores it, near enough to compare. */
export function normalizeQuestion(text: string): string {
  return text.normalize('NFKC').replace(HIDDEN_CHARS, '').replace(CONTROL_CHARS, '').replace(/\s+/g, ' ').trim();
}

/** This question's saved message among a chat's, or null. */
export function findSent(messages: ChatMessage[], turn: Pick<Outgoing, 'text' | 'knownIds' | 'turnId'>): ChatMessage | null {
  const mine = messages.filter((m) => m.role === 'user');
  if (turn.turnId) return mine.find((m) => m.turnId === turn.turnId) ?? null;
  const wanted = normalizeQuestion(turn.text);
  const known = new Set(turn.knownIds);
  for (let i = mine.length - 1; i >= 0; i -= 1) {
    if (!known.has(mine[i].id) && normalizeQuestion(mine[i].text) === wanted) return mine[i];
  }
  return null;
}

/** A reply to this turn that the chat did not hold when the question was last sent. */
export function hasNewReply(messages: ChatMessage[], turnId: string, knownIds: string[]): boolean {
  return messages.some((m) => m.role === 'assistant' && m.turnId === turnId && !knownIds.includes(m.id));
}

/** When the latest attempt at a saved question began: a question asked again counts from then. */
const attemptedAt = (message: ChatMessage) => Date.parse(message.askedAt ?? message.createdAt);

/** A saved question the server may still be answering. */
export function isLivePending(message: ChatMessage, now: number): boolean {
  if (message.role !== 'user' || message.outcome !== 'pending') return false;
  const at = attemptedAt(message);
  return Number.isNaN(at) || now - at < STALE_TURN_MS;
}

export function hasLivePending(messages: ChatMessage[] | undefined, now: number): boolean {
  return (messages ?? []).some((m) => isLivePending(m, now));
}

/** When the first of the pending questions counts as dead, or null when none is pending. */
export function nextStaleAt(messages: ChatMessage[], now: number): number | null {
  const times = messages.filter((m) => isLivePending(m, now)).map((m) => attemptedAt(m) + STALE_TURN_MS);
  const known = times.filter((at) => !Number.isNaN(at));
  return known.length ? Math.min(...known) : null;
}

/** A saved question and reply into a chat, replacing what that turn had before, in its place. */
export function mergeTurn(
  detail: ChatDetail | undefined,
  chat: { id: string; title: string },
  messages: (ChatMessage | null | undefined)[],
  draft?: AssistantDraft | null,
): ChatDetail {
  const fresh = messages.filter((m): m is ChatMessage => !!m);
  const turns = new Set(fresh.map((m) => m.turnId).filter(Boolean));
  const ids = new Set(fresh.map((m) => m.id));
  const old = detail?.messages ?? [];
  const replaced = (m: ChatMessage) => ids.has(m.id) || (!!m.turnId && turns.has(m.turnId));
  const kept = old.filter((m) => !replaced(m));
  // Nothing before the first replaced message was replaced, so it keeps its place.
  const first = old.findIndex(replaced);
  const at = first < 0 ? kept.length : first;
  const merged: ChatDetail = {
    // What else the chat held (older pages, the draft that waits) is kept.
    ...detail,
    chat: { ...detail?.chat, ...chat },
    messages: [...kept.slice(0, at), ...fresh, ...kept.slice(at)],
    draft: draft === undefined ? (detail?.draft ?? null) : draft,
  };
  // A new draft is the one that waits now.
  if (draft?.status === 'WAITING_APPROVAL') merged.waitingDraft = { id: draft.id, type: draft.type, taskNumber: draft.taskNumber, chatId: chat.id };
  return merged;
}

export type ChatRow =
  | { kind: 'message'; key: string; message: ChatMessage }
  /** The question on its way, not yet seen in the saved chat. */
  | { kind: 'outgoing'; key: string; outgoing: Outgoing }
  /** How the question above stands: sending again, or waiting for the server's answer. */
  | { kind: 'status'; key: string; outgoing: Outgoing }
  | { kind: 'waiting'; key: string; message: ChatMessage }
  /** Pending too long: it can be asked again. */
  | { kind: 'stale'; key: string; message: ChatMessage };

/** What the chat shows: its saved messages, plus where the latest question stands. */
export function chatRows(messages: ChatMessage[], outgoing: Outgoing | null, chatId: string | null, now: number): ChatRow[] {
  const here = outgoing && outgoing.chatId === chatId ? outgoing : null;
  /** One that waits its turn: each time the server has saved that there is no answer yet. */
  const queued = here?.phase === 'queued' && !here.turnId ? findSent(messages, here) : null;
  const askedAgain = here ? (here.turnId ?? queued?.turnId ?? null) : null;
  const rows: ChatRow[] = [];
  for (const message of messages) {
    const retried = here !== null && askedAgain !== null && message.turnId === askedAgain;
    // The old "not answered" line goes while the turn is asked again; a reply that came since is shown.
    if (retried && message.role === 'assistant' && (here.phase === 'queued' || here.knownIds.includes(message.id))) continue;
    rows.push({ kind: 'message', key: message.id, message });
    if (message.role !== 'user') continue;
    if (retried) {
      rows.push({ kind: 'status', key: here.clientKey, outgoing: here });
    } else if (message.outcome === 'pending') {
      rows.push({ kind: isLivePending(message, now) ? 'waiting' : 'stale', key: `${message.id}-waiting`, message });
    }
  }
  if (here && !here.turnId) {
    const saved = findSent(messages, here);
    // A new chat has no saved messages yet; a failed send whose question was saved shows as the saved turn.
    if (!saved) rows.push({ kind: 'outgoing', key: here.clientKey, outgoing: here });
  }
  return rows;
}

/** Whether a question that was stopped left nothing behind: its words go back into the box then. Null while it is not over. */
export function stoppedWithNothing(messages: ChatMessage[], turnId: string): boolean | null {
  const question = messages.find((m) => m.role === 'user' && m.turnId === turnId);
  if (!question || question.outcome === 'pending') return null;
  return question.outcome === 'stopped' && !messages.some((m) => m.role === 'assistant' && m.turnId === turnId && m.text.trim() !== '');
}

export type TurnDeps = {
  post(turn: Outgoing): Promise<ChatTurnReply>;
  getChat(chatId: string): Promise<ChatDetail>;
  /** The person's own app chats, newest first. */
  listChats(): Promise<ChatSummary[]>;
  sleep(ms: number): Promise<void>;
  now(): number;
  online(): boolean;
  /** False once the person signed out or switched workspace: nothing more may be sent or shown. */
  alive(): boolean;
  /** Waits until the chat is the page in front. False once it is closed. */
  inFront(): Promise<boolean>;
  /** The person wants no answer to this question any more. */
  isStopped(): boolean;
  onPhase(phase: Outgoing['phase'], retryAt?: number): void;
};

export type TurnEnd =
  | { kind: 'answered'; reply: ChatTurnReply }
  /** Found in the saved chat, answered or still pending: the chat takes it from here. */
  | { kind: 'found'; detail: ChatDetail; message: ChatMessage }
  | { kind: 'failed'; message: string; chatGone?: boolean }
  | { kind: 'dropped' };

const NO_ANSWER = 'No answer yet. Try again: it won’t be charged twice.';

export async function runTurn(deps: TurnDeps, turn: Outgoing): Promise<TurnEnd> {
  let waited = false;
  let resends = 0;
  let queuedSince: number | null = null;
  for (;;) {
    if (!deps.alive()) return { kind: 'dropped' };
    if (queuedSince === null) deps.onPhase('sending');
    let failure: SendError;
    try {
      const reply = await deps.post(turn);
      if (!deps.alive()) return { kind: 'dropped' };
      queuedSince ??= deps.now();
      const isBusy = reply.status === 'failure' && reply.reason === 'busy';
      if (!isBusy || deps.isStopped() || deps.now() - queuedSince >= BUSY_FOR_MS) return { kind: 'answered', reply };
      // The same key: the server puts the answer in the place of this one. Only for somebody who looks at the chat: closed, it keeps this answer, and offers to try again.
      deps.onPhase('queued');
      const isOpen = (await deps.inFront()) && (await deps.sleep(BUSY_EVERY_MS).then(() => deps.inFront()));
      if (!deps.alive()) return { kind: 'dropped' };
      if (!isOpen || deps.isStopped()) return { kind: 'answered', reply };
      continue;
    } catch (err) {
      failure = classifySendError(err);
    }
    if (!deps.alive()) return { kind: 'dropped' };

    if (failure.kind === 'refused') return { kind: 'failed', message: failure.message, chatGone: failure.code === 'CHAT_NOT_FOUND' };
    if (failure.kind === 'rate_limited') {
      // One automatic retry, after the wait the server names.
      if (waited || failure.waitMs > MAX_AUTO_WAIT_MS) return { kind: 'failed', message: 'Many requests from this network. Try again in a little while.' };
      waited = true;
      deps.onPhase('rate_limited', deps.now() + failure.waitMs);
      await deps.sleep(failure.waitMs);
      continue;
    }

    deps.onPhase('checking');
    const looked = await lookFor(deps, turn);
    if (looked !== 'absent') return looked;
    // The server answered with an error and kept nothing: say so. No reply at all: it never arrived, so send it.
    if ((failure.kind === 'lost' && failure.status) || resends >= MAX_RESENDS) return { kind: 'failed', message: NO_ANSWER };
    resends += 1;
  }
}

/** Looks in the saved chat until the server can be reached; `absent` when it does not have the question. */
async function lookFor(deps: TurnDeps, turn: Outgoing): Promise<TurnEnd | 'absent'> {
  const deadline = deps.now() + STALE_TURN_MS;
  while (deps.now() < deadline) {
    await deps.sleep(POLL_MS);
    if (!deps.alive()) return { kind: 'dropped' };
    if (!deps.online()) continue;
    try {
      const found = turn.chatId ? await inChat(deps, turn, turn.chatId) : await inNewChats(deps, turn);
      if (!deps.alive()) return { kind: 'dropped' };
      return found ?? 'absent';
    } catch (err) {
      const failure = classifySendError(err);
      if (failure.kind === 'refused' && failure.status === 404) return { kind: 'failed', message: failure.message, chatGone: true };
      // Still no connection, or the server is restarting: look again.
    }
  }
  return { kind: 'failed', message: NO_ANSWER };
}

async function inChat(deps: TurnDeps, turn: Outgoing, chatId: string): Promise<TurnEnd | null> {
  const detail = await deps.getChat(chatId);
  const message = findSent(detail.messages, turn);
  if (!message) return null;
  // On Try again the question was there already. This attempt arrived only if it is waiting or has a new reply.
  if (turn.turnId && message.outcome !== 'pending' && !hasNewReply(detail.messages, turn.turnId, turn.knownIds)) return null;
  return { kind: 'found', detail, message };
}

/** A question that started a new chat: the lost reply held the chat's id, so look in the newest chats. */
async function inNewChats(deps: TurnDeps, turn: Outgoing): Promise<TurnEnd | null> {
  const known = new Set(turn.knownChatIds);
  const recent = (await deps.listChats()).filter((c) => !known.has(c.id)).slice(0, 3);
  for (const chat of recent) {
    const detail = await deps.getChat(chat.id);
    const message = findSent(detail.messages, turn);
    if (message && !(Date.parse(message.createdAt) < turn.startedAt - CLOCK_SKEW_MS)) return { kind: 'found', detail, message };
  }
  return null;
}

/** How an approve or cancel ended when its reply was lost; `unknown` when the server could not be reached. */
export type LostDecision = 'decided' | 'waiting' | 'running' | 'unknown';

/**
 * The reply to Approve or Cancel was lost: ask the server what became of the draft before saying anything. The server
 * runs a draft once, so a second tap on a draft still waiting is safe.
 */
export async function checkDecision(
  deps: Pick<TurnDeps, 'sleep' | 'alive'> & { getChat(): Promise<ChatDetail> },
  draftId: string,
  knownIds: string[],
  tries = 8,
): Promise<LostDecision> {
  const known = new Set(knownIds);
  let seen: LostDecision = 'unknown';
  for (let i = 0; i < tries && deps.alive(); i += 1) {
    await deps.sleep(POLL_MS);
    try {
      const detail = await deps.getChat();
      if (detail.messages.some((m) => m.kind === 'decision' && !known.has(m.id))) return 'decided';
      seen = detail.draft?.id === draftId && detail.draft.status === 'WAITING_APPROVAL' ? 'waiting' : 'running';
    } catch {
      // Not reachable yet: try again.
    }
  }
  return seen;
}
