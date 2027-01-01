import { describe, expect, it } from 'vitest';
import type { ChatMessage, ChatSummary } from './assistant';
import { addOlder, chatListRows, dayHeading, readChatPage, withOlder } from './chat-list';

// 2 January 2027, 09:00 in India.
const NOW = Date.parse('2027-01-02T03:30:00.000Z');
const chat = (id: string, updatedAt: string): ChatSummary => ({ id, title: id, updatedAt });
const message = (id: string, over: Partial<ChatMessage> = {}): ChatMessage => ({ id, role: 'user', kind: 'text', text: id, outcome: 'complete', turnId: null, createdAt: '2027-01-01T00:00:00.000Z', ...over });

describe('saved chats by day', () => {
  it('counts the day as India does', () => {
    expect(dayHeading('2027-01-01T19:00:00.000Z', NOW)).toBe('Today');
    expect(dayHeading('2027-01-01T10:00:00.000Z', NOW)).toBe('Yesterday');
    expect(dayHeading('2026-12-25T10:00:00.000Z', NOW)).toBe('25 December 2026');
    expect(dayHeading('2027-01-01T10:00:00.000Z', Date.parse('2027-03-01T00:00:00.000Z'))).toBe('1 January');
    expect(dayHeading('nonsense', NOW)).toBe('Earlier');
  });

  it('puts a heading where the day changes and lists a chat once', () => {
    const rows = chatListRows([chat('a', '2027-01-02T02:00:00.000Z'), chat('b', '2027-01-01T02:00:00.000Z'), chat('b', '2027-01-01T02:00:00.000Z'), chat('c', '2027-01-01T01:00:00.000Z')], NOW);
    expect(rows.map((row) => (row.kind === 'day' ? row.label : row.chat.id))).toEqual(['Today', 'a', 'Yesterday', 'b', 'c']);
  });
});

describe('a page of saved chats', () => {
  const chats = [chat('a', '2027-01-02T02:00:00.000Z')];

  it('is followed by its cursor until there is none', () => {
    expect(readChatPage({ success: true, data: { chats, nextCursor: 'c1', waitingDraft: null } })).toEqual({ items: chats, next: 'c1', total: null });
    expect(readChatPage({ success: true, data: { chats, nextCursor: null } }).next).toBeNull();
  });

  it('is empty for an answer that is none', () => {
    for (const nothing of [null, undefined, { data: null }, { data: {} }]) expect(readChatPage(nothing)).toEqual({ items: [], next: null, total: null });
  });
});

describe('older messages', () => {
  it('keeps each message once, the newest page winning', () => {
    const latest = [message('b', { text: 'new' }), message('c')];
    expect(withOlder([message('a'), message('b')], latest).map((m) => [m.id, m.text])).toEqual([['a', 'a'], ['b', 'new'], ['c', 'c']]);
    expect(withOlder([], latest)).toBe(latest);
  });

  it('drops a reply that was asked again', () => {
    const older = [message('old', { role: 'assistant', turnId: 't1' })];
    const latest = [message('fresh', { role: 'assistant', turnId: 't1' })];
    expect(withOlder(older, latest).map((m) => m.id)).toEqual(['fresh']);
  });

  it('holds what is on screen, so nothing is lost between two pages', () => {
    const first = addOlder(null, 'c1', { messages: [message('a')], olderCursor: 'x' }, [message('b'), message('c')]);
    expect(first).toMatchObject({ chatId: 'c1', cursor: 'x' });
    // The newest page moved on and no longer holds "b".
    expect(withOlder(first.messages, [message('c'), message('d')]).map((m) => m.id)).toEqual(['a', 'b', 'c', 'd']);
    const second = addOlder(first, 'c1', { messages: [message('0')], olderCursor: null }, [message('c'), message('d')]);
    expect(second.messages.map((m) => m.id)).toEqual(['0', 'a', 'b', 'c', 'd']);
    expect(second.cursor).toBeNull();
    // Another chat starts over.
    expect(addOlder(first, 'c2', { messages: [message('z')] }, [message('y')]).messages.map((m) => m.id)).toEqual(['z', 'y']);
  });
});
