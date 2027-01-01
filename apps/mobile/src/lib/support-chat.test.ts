import { describe, expect, it } from 'vitest';
import {
  badgeText,
  botIsWriting,
  draftProblem,
  humanMinutes,
  isActive,
  isResolved,
  isWithBot,
  mayAskForPerson,
  markPending,
  mergeMessages,
  messageToMarkRead,
  replyToSay,
  requestLine,
  settlePending,
  statusLine,
  SUPPORT_DISCLOSURE,
  supportErrorMessage,
  toRetry,
  type PendingMessage,
  type SupportConversation,
  type SupportMessage,
} from './support-chat';

const conv = (over: Partial<SupportConversation> = {}): SupportConversation => ({
  id: 'c1',
  status: 'BOT',
  createdAt: '2026-12-05T10:00:00Z',
  resolvedAt: null,
  rating: null,
  canReopen: false,
  typicalFirstResponseMinutes: null,
  ticketRef: null,
  teamName: null,
  unread: 0,
  ...over,
});
const msg = (id: string, sender: SupportMessage['sender'], at: string, clientKey: string | null = null): SupportMessage => ({ id, sender, body: `${sender} ${id}`, createdAt: at, clientKey, fromTeam: sender === 'AGENT', helpful: null });

describe('support chat on the phone: the same words as the web', () => {
  it('says who is answering and what to expect', () => {
    expect(statusLine(null)).toMatch(/assistant, an AI, answers first; a person can take over/);
    expect(statusLine(conv())).toMatch(/an AI\. Ask for a person at any time/);
    expect(statusLine(conv({ status: 'WAITING_HUMAN', typicalFirstResponseMinutes: 90 }))).toMatch(/about 2 hours/);
    expect(statusLine(conv({ status: 'WAITING_HUMAN' }))).toMatch(/as soon as they can/);
    expect(statusLine(conv({ status: 'HUMAN' }))).toMatch(/A person from the SoftDigit team/);
    expect(statusLine(conv({ status: 'RESOLVED' }))).toBe('This conversation is resolved.');
    expect(SUPPORT_DISCLOSURE).toMatch(/AI assistant first/);
    expect(SUPPORT_DISCLOSURE).toMatch(/Never share passwords, card numbers or one-time codes/);
    expect(humanMinutes(1)).toBe('1 minute');
    expect(humanMinutes(45)).toBe('45 minutes');
  });

  it('only open conversations count as active', () => {
    expect(isActive(conv())).toBe(true);
    expect(isActive(conv({ status: 'PENDING_CUSTOMER' }))).toBe(true);
    expect(isActive(conv({ status: 'RESOLVED' }))).toBe(false);
    expect(isActive(null)).toBe(false);
  });

  it('offers a person while the assistant answers, and for a new conversation', () => {
    const offered = ([null, 'BOT', 'WAITING_HUMAN', 'HUMAN', 'PENDING_CUSTOMER', 'RESOLVED', 'CLOSED'] as const).filter((status) => mayAskForPerson(status && conv({ status })));
    expect(offered).toEqual([null, 'BOT', 'RESOLVED']);
    expect([isWithBot(conv({ status: 'BOT' })), isWithBot(null), isResolved(conv({ status: 'RESOLVED' })), isResolved(conv({ status: 'CLOSED' }))]).toEqual([true, false, true, false]);
  });
});

describe('messages, retries and duplicates', () => {
  it('merges without duplicates, in time order, and starts over for a new conversation', () => {
    const a = msg('a', 'USER', '2026-12-05T10:00:00Z');
    const b = msg('b', 'BOT', '2026-12-05T10:00:05Z');
    const base = [a];
    expect(mergeMessages(base, [a])).toBe(base);
    expect(mergeMessages(base, [b, b, a]).map((m) => m.id)).toEqual(['a', 'b']);
    expect(mergeMessages([b], [a]).map((m) => m.id)).toEqual(['a', 'b']);
    expect(mergeMessages(base, [b], true).map((m) => m.id)).toEqual(['b']);
  });

  it('a message stored by the server leaves the pending list, matched by its key', () => {
    const pending: PendingMessage[] = [{ clientKey: 'k1', body: 'Hi', state: 'sending' }, { clientKey: 'k2', body: 'Still there?', state: 'failed' }];
    expect(settlePending(pending, [msg('a', 'USER', '2026-12-05T10:00:00Z', 'k1')])).toEqual([pending[1]]);
    expect(settlePending(pending, [msg('b', 'BOT', '2026-12-05T10:00:01Z')])).toBe(pending);
  });

  it('retries failed messages with their original keys after reconnecting', () => {
    let pending: PendingMessage[] = [{ clientKey: 'k1', body: 'Hi', state: 'sending' }];
    pending = markPending(pending, 'k1', 'failed');
    expect(toRetry(pending)).toEqual([{ clientKey: 'k1', body: 'Hi', state: 'failed' }]);
    pending = markPending(pending, 'k1', 'sending');
    expect(toRetry(pending)).toEqual([]);
  });

  it('refuses an empty or too long message', () => {
    expect(draftProblem('   ')).toBe('Write a message first.');
    expect(draftProblem('x'.repeat(4001))).toMatch(/up to 4,000 characters/);
    expect(draftProblem('Hello')).toBeNull();
  });

  it('shows "writing" only while the bot owes a reply', () => {
    const user = msg('a', 'USER', '2026-12-05T10:00:00Z');
    expect(botIsWriting(conv(), [user], [])).toBe(true);
    expect(botIsWriting(conv({ status: 'HUMAN' }), [user], [])).toBe(false);
    expect(botIsWriting(conv(), [user, msg('b', 'BOT', '2026-12-05T10:00:02Z')], [])).toBe(false);
    expect(botIsWriting(conv(), [user], [{ clientKey: 'k', body: 'x', state: 'sending' }])).toBe(false);
  });
});

describe('unread state shared with the web', () => {
  const messages = [msg('a', 'USER', '2026-12-05T10:00:00Z'), msg('b', 'AGENT', '2026-12-05T10:01:00Z')];

  it('marks the newest message read once, only while the chat is on screen and the server counts unread replies', () => {
    expect(messageToMarkRead({ visible: true, conversation: conv({ unread: 1 }), messages, alreadyMarked: null })).toBe('b');
    expect(messageToMarkRead({ visible: true, conversation: conv({ unread: 1 }), messages, alreadyMarked: 'b' })).toBeNull();
    expect(messageToMarkRead({ visible: false, conversation: conv({ unread: 1 }), messages, alreadyMarked: null })).toBeNull();
    // Already read on the website: nothing to send.
    expect(messageToMarkRead({ visible: true, conversation: conv({ unread: 0 }), messages, alreadyMarked: null })).toBeNull();
    expect(messageToMarkRead({ visible: true, conversation: null, messages, alreadyMarked: null })).toBeNull();
  });

  it('badge: nothing, a count, or 9+, and nothing when chat is off', () => {
    expect(badgeText(undefined)).toBeNull();
    expect(badgeText({ available: true, conversationId: 'c1', status: 'HUMAN', unread: 0 })).toBeNull();
    expect(badgeText({ available: true, conversationId: 'c1', status: 'HUMAN', unread: 3 })).toBe('3');
    expect(badgeText({ available: true, conversationId: 'c1', status: 'HUMAN', unread: 12 })).toBe('9+');
    expect(badgeText({ available: false, conversationId: null, status: null, unread: 5 })).toBeNull();
  });
});

describe('errors in plain words', () => {
  it('names offline, chat off, a closed conversation and throttling', () => {
    expect(supportErrorMessage(undefined, undefined, 'x')).toMatch(/sent when you are back online/);
    expect(supportErrorMessage(403, 'SUPPORT_CHAT_OFF', 'x')).toMatch(/not turned on for this workspace/);
    expect(supportErrorMessage(409, 'SUPPORT_REOPEN_CLOSED', 'x')).toMatch(/can no longer be reopened/);
    expect(supportErrorMessage(429, undefined, 'x')).toMatch(/Too many messages/);
    expect(supportErrorMessage(500, undefined, 'fallback')).toBe('fallback');
  });
});

describe('request number and new replies', () => {
  it('quotes the request once the chat is with the team', () => {
    expect(requestLine(null)).toBeNull();
    expect(requestLine(conv())).toBeNull();
    expect(requestLine(conv({ ticketRef: 'SUP-12' }))).toBe('Your request is SUP-12');
    expect(requestLine(conv({ ticketRef: 'SUP-12', teamName: 'Billing' }))).toBe('Your request is SUP-12 · Billing');
  });

  it('reads a new reply once, never the person\'s own line', () => {
    const mine = msg('1', 'USER', '2026-12-05T10:00:00Z');
    const reply = msg('2', 'BOT', '2026-12-05T10:00:05Z');
    expect(replyToSay([], null)).toBeNull();
    expect(replyToSay([mine], null)).toBeNull();
    expect(replyToSay([mine, reply], '1')).toBe(reply);
    expect(replyToSay([mine, reply], '2')).toBeNull();
  });
});
