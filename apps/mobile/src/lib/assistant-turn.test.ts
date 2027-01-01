import { describe, expect, it, vi } from 'vitest';
import type { ChatDetail, ChatMessage, ChatTurnReply } from './assistant';
import { chatRows, checkDecision, classifySendError, findSent, hasNewReply, mergeTurn, nextStaleAt, retryAfterMs, runTurn, STALE_TURN_MS, type Outgoing, type TurnDeps } from './assistant-turn';

const NOW = Date.parse('2027-01-01T10:00:00.000Z');
const QUESTION = 'How are sales this week?';

const message = (over: Partial<ChatMessage> = {}): ChatMessage => ({ id: 'm1', role: 'user', kind: 'text', text: QUESTION, outcome: 'complete', turnId: 't1', createdAt: new Date(NOW).toISOString(), ...over });
const detail = (messages: ChatMessage[], id = 'c1'): ChatDetail => ({ chat: { id, title: 'Sales' }, messages, draft: null });
const turn = (over: Partial<Outgoing> = {}): Outgoing => ({ clientKey: 'key-1', chatId: 'c1', text: QUESTION, startedAt: NOW, knownIds: [], knownChatIds: [], phase: 'sending', ...over });
const reply: ChatTurnReply = { status: 'ok', chat: { id: 'c1', title: 'Sales' }, turnId: 't1', userMessage: message(), message: message({ id: 'm2', role: 'assistant', text: 'Up.' }), draft: null };

const noReply = { message: 'timeout of 150000ms exceeded', code: 'ECONNABORTED' };
const refusal = (status: number, code?: string, headers: Record<string, unknown> = {}) => ({ response: { status, headers, data: { success: false, error: { code, message: 'Refused' } } } });

/** A clock that only moves when the code waits. */
function fake(over: Partial<TurnDeps> = {}) {
  let now = NOW;
  const phases: string[] = [];
  const deps: TurnDeps = {
    post: vi.fn<TurnDeps['post']>().mockResolvedValue(reply),
    getChat: vi.fn<TurnDeps['getChat']>().mockResolvedValue(detail([])),
    listChats: vi.fn<TurnDeps['listChats']>().mockResolvedValue([]),
    sleep: async (ms) => {
      now += ms;
    },
    now: () => now,
    online: () => true,
    alive: () => true,
    onPhase: (phase) => phases.push(phase),
    ...over,
  };
  return { deps, phases, elapsed: () => now - NOW };
}

describe('Ask AI: reading a refused or lost request', () => {
  it('takes the wait a 429 names, from the header or the body', () => {
    expect(retryAfterMs(refusal(429, 'TOO_MANY', { 'retry-after-global': '20' }))).toBe(20_000);
    expect(retryAfterMs({ response: { status: 429, data: { error: { details: { retry_after: 7 } } } } })).toBe(7_000);
    expect(retryAfterMs(refusal(429))).toBeNull();
  });

  it('tells a lost request from a busy one and from a refusal', () => {
    expect(classifySendError(noReply)).toEqual({ kind: 'lost' });
    expect(classifySendError(refusal(502))).toEqual({ kind: 'lost', status: 502 });
    expect(classifySendError(refusal(409, 'TURN_IN_PROGRESS'))).toEqual({ kind: 'busy' });
    expect(classifySendError(refusal(429))).toEqual({ kind: 'rate_limited', waitMs: 20_000 });
    expect(classifySendError(refusal(403, 'FORBIDDEN'))).toEqual({ kind: 'refused', status: 403, code: 'FORBIDDEN', message: 'Refused' });
  });
});

describe('Ask AI: the saved chat', () => {
  it('finds the question just sent, not an older one with the same words', () => {
    const messages = [message({ id: 'old', turnId: 't0' }), message({ id: 'new', turnId: 't9' })];
    expect(findSent(messages, { text: `  ${QUESTION} `, knownIds: ['old'] })?.id).toBe('new');
    expect(findSent(messages, { text: QUESTION, knownIds: ['old', 'new'] })).toBeNull();
    expect(findSent(messages, { text: 'other', knownIds: [], turnId: 't0' })?.id).toBe('old');
  });

  it('compares a question as the server stores it, without the invisible characters', () => {
    // A joiner typed with the question is gone from the saved one.
    expect(findSent([message({ text: 'stock of rice bags' })], { text: 'stock of ri\u200dce\u200c   bags', knownIds: [] })?.id).toBe('m1');
  });

  it('knows when a pending question will count as dead', () => {
    expect(nextStaleAt([message({ outcome: 'pending' })], NOW + 1000)).toBe(NOW + STALE_TURN_MS);
    expect(nextStaleAt([message({ outcome: 'pending' })], NOW + STALE_TURN_MS)).toBeNull();
    expect(nextStaleAt([message()], NOW)).toBeNull();
  });

  it('puts a turn back in its place', () => {
    const before = detail([message({ id: 'a', turnId: 't1' }), message({ id: 'b', turnId: 't1', role: 'assistant', outcome: 'failed' }), message({ id: 'c', turnId: 't2' })]);
    const after = mergeTurn(before, before.chat, [message({ id: 'a', turnId: 't1' }), message({ id: 'b2', turnId: 't1', role: 'assistant' })]);
    expect(after.messages.map((m) => m.id)).toEqual(['a', 'b2', 'c']);
    expect(mergeTurn(undefined, before.chat, [message({ id: 'z' }), null], null).messages.map((m) => m.id)).toEqual(['z']);
  });

  it('keeps what else the chat held, and takes a new draft as the waiting one', () => {
    const held: ChatDetail = { ...detail([]), hasMore: true, olderCursor: 'x' };
    const draft = { id: 'd1', taskNumber: 4, type: 'purchase.create_po', summary: 'PO', status: 'WAITING_APPROVAL' as const, createdAt: new Date(NOW).toISOString() };
    const after = mergeTurn(held, held.chat, [message()], draft);
    expect(after).toMatchObject({ hasMore: true, olderCursor: 'x', waitingDraft: { id: 'd1', taskNumber: 4, chatId: 'c1' } });
  });

  it('shows a pending question as waiting, and as stale after ten minutes', () => {
    const pending = [message({ outcome: 'pending' })];
    expect(chatRows(pending, null, 'c1', NOW + 1000).map((r) => r.kind)).toEqual(['message', 'waiting']);
    expect(chatRows(pending, null, 'c1', NOW + STALE_TURN_MS).map((r) => r.kind)).toEqual(['message', 'stale']);
  });

  it('shows the question on its way once, and not in another chat', () => {
    expect(chatRows([], turn({ chatId: null }), null, NOW).map((r) => r.kind)).toEqual(['outgoing']);
    expect(chatRows([message({ outcome: 'pending' })], turn(), 'c1', NOW).map((r) => r.kind)).toEqual(['message', 'waiting']);
    expect(chatRows([], turn(), 'c2', NOW)).toEqual([]);
  });

  it('replaces the failed answer while a turn is asked again', () => {
    const messages = [message({ outcome: 'failed' }), message({ id: 'm2', role: 'assistant', outcome: 'failed' })];
    expect(chatRows(messages, turn({ turnId: 't1', knownIds: ['m1', 'm2'] }), 'c1', NOW).map((r) => r.kind)).toEqual(['message', 'status']);
  });

  it('shows the answer of a turn asked again, hiding only the replies it already had', () => {
    const messages = [message(), message({ id: 'm3', role: 'assistant', text: 'Up.' })];
    const rows = chatRows(messages, turn({ turnId: 't1', knownIds: ['m1', 'm2'], phase: 'failed' }), 'c1', NOW);
    expect(rows.map((r) => [r.kind, r.key])).toEqual([['message', 'm1'], ['status', 'key-1'], ['message', 'm3']]);
    expect(hasNewReply(messages, 't1', ['m1', 'm2'])).toBe(true);
    expect(hasNewReply(messages, 't1', ['m1', 'm3'])).toBe(false);
    expect(hasNewReply(messages, 't2', [])).toBe(false);
  });

  it('counts a question asked again from that attempt, not from when it was first asked', () => {
    const first = new Date(NOW - 3_600_000).toISOString();
    const again = [message({ outcome: 'pending', createdAt: first, askedAt: new Date(NOW).toISOString() })];
    expect(chatRows(again, null, 'c1', NOW + 1000).map((r) => r.kind)).toEqual(['message', 'waiting']);
    expect(nextStaleAt(again, NOW + 1000)).toBe(NOW + STALE_TURN_MS);
    expect(nextStaleAt([message({ outcome: 'pending', createdAt: first })], NOW)).toBeNull();
  });
});

describe('Ask AI: one question, to a saved answer', () => {
  it('returns the reply', async () => {
    const h = fake();
    await expect(runTurn(h.deps, turn())).resolves.toEqual({ kind: 'answered', reply });
  });

  it('retries once after the wait a 429 names, with the same key', async () => {
    const post = vi.fn<TurnDeps['post']>().mockRejectedValueOnce(refusal(429, 'TOO_MANY', { 'retry-after-global': '20' })).mockResolvedValue(reply);
    const h = fake({ post });
    await expect(runTurn(h.deps, turn())).resolves.toMatchObject({ kind: 'answered' });
    expect(h.elapsed()).toBe(20_000);
    expect(h.phases).toEqual(['sending', 'rate_limited', 'sending']);
    expect(post.mock.calls.map(([t]) => t.clientKey)).toEqual(['key-1', 'key-1']);
  });

  it('gives up on a second 429', async () => {
    const post = vi.fn<TurnDeps['post']>().mockRejectedValue(refusal(429));
    await expect(runTurn(fake({ post }).deps, turn())).resolves.toMatchObject({ kind: 'failed' });
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('looks a lost question up in the chat instead of asking again', async () => {
    const post = vi.fn<TurnDeps['post']>().mockRejectedValue(noReply);
    const getChat = vi.fn<TurnDeps['getChat']>().mockRejectedValueOnce(noReply).mockResolvedValue(detail([message({ outcome: 'pending' })]));
    const end = await runTurn(fake({ post, getChat }).deps, turn());
    expect(end).toMatchObject({ kind: 'found', message: { id: 'm1', outcome: 'pending' } });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('waits for the connection before looking', async () => {
    let online = false;
    const getChat = vi.fn<TurnDeps['getChat']>().mockResolvedValue(detail([message()]));
    const h = fake({ post: vi.fn<TurnDeps['post']>().mockRejectedValue(noReply), getChat, online: () => online });
    const sleep = h.deps.sleep;
    h.deps.sleep = async (ms) => {
      await sleep(ms);
      online = h.elapsed() > 10_000;
    };
    await expect(runTurn(h.deps, turn())).resolves.toMatchObject({ kind: 'found' });
    expect(getChat).toHaveBeenCalledTimes(1);
  });

  it('sends a question that never arrived again, with the same key', async () => {
    const post = vi.fn<TurnDeps['post']>().mockRejectedValueOnce(noReply).mockResolvedValue(reply);
    await expect(runTurn(fake({ post }).deps, turn())).resolves.toMatchObject({ kind: 'answered' });
    expect(post.mock.calls.map(([t]) => t.clientKey)).toEqual(['key-1', 'key-1']);
  });

  it('sends a lost Try again once more, with the same key, instead of taking the old answer for it', async () => {
    const before = [message({ outcome: 'failed' }), message({ id: 'old', role: 'assistant', outcome: 'failed' })];
    const post = vi.fn<TurnDeps['post']>().mockRejectedValueOnce(noReply).mockResolvedValue(reply);
    const getChat = vi.fn<TurnDeps['getChat']>().mockResolvedValue(detail(before));
    await expect(runTurn(fake({ post, getChat }).deps, turn({ turnId: 't1', knownIds: ['m1', 'old'] }))).resolves.toMatchObject({ kind: 'answered' });
    expect(post.mock.calls.map(([t]) => t.clientKey)).toEqual(['key-1', 'key-1']);
  });

  it('takes a Try again as arrived once the turn waits or has a new reply', async () => {
    for (const messages of [[message({ outcome: 'pending' })], [message(), message({ id: 'new', role: 'assistant' })]]) {
      const post = vi.fn<TurnDeps['post']>().mockRejectedValue(noReply);
      const getChat = vi.fn<TurnDeps['getChat']>().mockResolvedValue(detail(messages));
      await expect(runTurn(fake({ post, getChat }).deps, turn({ turnId: 't1', knownIds: ['m1', 'old'] }))).resolves.toMatchObject({ kind: 'found' });
      expect(post).toHaveBeenCalledTimes(1);
    }
  });

  it('says so when the server failed and kept nothing', async () => {
    const post = vi.fn<TurnDeps['post']>().mockRejectedValue(refusal(500));
    await expect(runTurn(fake({ post }).deps, turn())).resolves.toMatchObject({ kind: 'failed' });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('waits on a question already being answered', async () => {
    const post = vi.fn<TurnDeps['post']>().mockRejectedValue(refusal(409, 'TURN_IN_PROGRESS'));
    const getChat = vi.fn<TurnDeps['getChat']>().mockResolvedValue(detail([message({ outcome: 'pending' })]));
    await expect(runTurn(fake({ post, getChat }).deps, turn())).resolves.toMatchObject({ kind: 'found' });
  });

  it('finds the chat a lost first question started', async () => {
    const listChats = vi.fn<TurnDeps['listChats']>().mockResolvedValue([{ id: 'new', title: 'Sales', updatedAt: '' }, { id: 'old', title: 'Sales', updatedAt: '' }]);
    const getChat = vi.fn<TurnDeps['getChat']>().mockResolvedValue(detail([message()], 'new'));
    const end = await runTurn(fake({ post: vi.fn<TurnDeps['post']>().mockRejectedValue(noReply), listChats, getChat }).deps, turn({ chatId: null, knownChatIds: ['old'] }));
    expect(end).toMatchObject({ kind: 'found', detail: { chat: { id: 'new' } } });
    expect(getChat).toHaveBeenCalledTimes(1);
  });

  it('does not take an earlier chat with the same question for the new one', async () => {
    const post = vi.fn<TurnDeps['post']>().mockRejectedValueOnce(noReply).mockResolvedValue(reply);
    const listChats = vi.fn<TurnDeps['listChats']>().mockResolvedValue([{ id: 'earlier', title: 'Sales', updatedAt: '' }]);
    const getChat = vi.fn<TurnDeps['getChat']>().mockResolvedValue(detail([message({ createdAt: new Date(NOW - 3_600_000).toISOString() })]));
    await expect(runTurn(fake({ post, listChats, getChat }).deps, turn({ chatId: null }))).resolves.toMatchObject({ kind: 'answered' });
  });

  it('stops, sending nothing more, after a workspace switch', async () => {
    let alive = true;
    const post = vi.fn<TurnDeps['post']>().mockImplementation(async () => {
      alive = false;
      throw noReply;
    });
    const h = fake({ post, alive: () => alive });
    await expect(runTurn(h.deps, turn())).resolves.toEqual({ kind: 'dropped' });
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('stops looking after ten minutes', async () => {
    const h = fake({ post: vi.fn<TurnDeps['post']>().mockRejectedValue(noReply), getChat: vi.fn<TurnDeps['getChat']>().mockRejectedValue(noReply) });
    await expect(runTurn(h.deps, turn())).resolves.toMatchObject({ kind: 'failed' });
    expect(h.elapsed()).toBeGreaterThanOrEqual(STALE_TURN_MS);
  });

  it('reports a chat deleted elsewhere', async () => {
    const post = vi.fn<TurnDeps['post']>().mockRejectedValue(refusal(404, 'CHAT_NOT_FOUND'));
    await expect(runTurn(fake({ post }).deps, turn())).resolves.toEqual({ kind: 'failed', message: 'Refused', chatGone: true });
  });
});

describe('Ask AI: an approval whose reply was lost', () => {
  const waiting = { ...detail([]), draft: { id: 'd1', taskNumber: 1, type: 'x', summary: '', status: 'WAITING_APPROVAL' as const, createdAt: '' } };
  const deps = (getChat: () => Promise<ChatDetail>) => ({ getChat, sleep: async () => undefined, alive: () => true });

  it('asks the server what happened', async () => {
    const decided = detail([message({ id: 'done', role: 'assistant', kind: 'decision' })]);
    await expect(checkDecision(deps(async () => decided), 'd1', [])).resolves.toBe('decided');
    await expect(checkDecision(deps(async () => waiting), 'd1', [])).resolves.toBe('waiting');
    await expect(checkDecision(deps(async () => detail([])), 'd1', [])).resolves.toBe('running');
    await expect(
      checkDecision(
        deps(async () => {
          throw noReply;
        }),
        'd1',
        [],
      ),
    ).resolves.toBe('unknown');
  });
});
