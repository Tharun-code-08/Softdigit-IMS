import { describe, expect, it } from 'vitest';
import { afterSend, filled, hasChatNews, isFilled, lastText, startingValues, tellsChatNews, tickOf, timeLeft, usableTemplates } from './chat';
import type { Chat, Template } from './types';

const template = (more: Partial<Template> = {}): Template => ({ id: 't1', title: 'Price ready', category: 'UTILITY', body: 'Hello {{1}}, your price for {{2}} is ready.', variables: ['name', 'item'], status: 'APPROVED', ...more });
const agreed = (state: 'YES' | 'NO' | 'UNKNOWN'): Pick<Chat, 'permissions'> => ({ permissions: [{ channel: 'WHATSAPP', purpose: 'PROMOTION', state }] });

describe('a chat with a customer', () => {
  it('says how long they can be answered freely', () => {
    const now = Date.parse('2027-01-02T10:00:00Z');
    expect(timeLeft('2027-01-02T13:19:30Z', now)).toBe('You can write freely for 3 h 20 min');
    expect(timeLeft('2027-01-02T10:05:00Z', now)).toBe('You can write freely for 5 min');
    expect([timeLeft('2027-01-02T09:59:00Z', now), timeLeft(null, now)]).toEqual([null, null]);
  });

  it('offers only approved messages, and offers only to who agreed to them', () => {
    const all = [template(), template({ id: 't2', status: 'PENDING' }), template({ id: 't3', category: 'MARKETING' })];
    expect(usableTemplates(all, agreed('UNKNOWN')).map((one) => one.id)).toEqual(['t1']);
    expect(usableTemplates(all, agreed('YES')).map((one) => one.id)).toEqual(['t1', 't3']);
  });

  it('fills the blanks, and shows which one is still empty', () => {
    const values = startingValues(template(), { name: 'Ravi Kumar' });
    expect(values).toEqual(['Ravi', '']);
    expect(filled(template(), values)).toBe('Hello Ravi, your price for {{item}} is ready.');
    expect([isFilled(template(), values), isFilled(template(), ['Ravi', '20 chairs']), isFilled(template(), ['Ravi'])]).toEqual([false, true, false]);
    expect(filled(template(), ['Ravi', '20 chairs'])).toBe('Hello Ravi, your price for 20 chairs is ready.');
  });

  it('keeps what was typed when it did not go, and does not invite a second one when nobody knows', () => {
    expect(afterSend({ status: 'SENT', error: null })).toEqual({ clear: true, problem: null, refused: false });
    expect(afterSend({ status: 'FAILED', error: 'Number not on WhatsApp' })).toEqual({ clear: false, problem: 'Number not on WhatsApp', refused: true });
    expect(afterSend({ status: 'UNKNOWN', error: null })).toMatchObject({ clear: true, refused: false, problem: expect.stringMatching(/Look whether it arrived/) });
  });

  it('is read again only when the counts of the inbox say that something is new', () => {
    const before = { mine: 2, unassigned: 1, waiting: 1, messagesThisMonth: 40 };
    expect(hasChatNews(before, { ...before })).toBe(false);
    expect(hasChatNews(undefined, before)).toBe(false);
    for (const more of [{ mine: 3 }, { unassigned: 0 }, { waiting: 0 }]) expect(hasChatNews(before, { ...before, ...more })).toBe(true);
    // They wrote once more while they were waiting already.
    expect(hasChatNews(before, { ...before, messagesThisMonth: 41 })).toBe(true);
  });

  it('is read by the clock with an older server, whose counts do not tell of every message', () => {
    expect([tellsChatNews(undefined), tellsChatNews({ mine: 1, unassigned: 0, waiting: 1 })]).toEqual([false, false]);
    expect(tellsChatNews({ mine: 0, unassigned: 0, waiting: 0, messagesThisMonth: 0 })).toBe(true);
  });

  it('shows the last message in one line', () => {
    expect(lastText({ last: { direction: 'IN', kind: 'text', body: 'Do you\nhave chairs?' } })).toBe('Do you have chairs?');
    expect(lastText({ last: { direction: 'OUT', kind: 'image', body: '' } })).toBe('You: Photo');
    expect(lastText({ last: null })).toBe('Nothing said yet');
    expect([tickOf({ direction: 'OUT', status: 'READ' }), tickOf({ direction: 'IN', status: 'RECEIVED' })]).toEqual(['Read', '']);
  });
});
