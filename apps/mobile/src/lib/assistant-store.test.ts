import { describe, expect, it } from 'vitest';
import { assistantGeneration, useAssistantStore } from '@/store/assistantStore';
import { useAuthStore, type AuthUser } from '@/store/authStore';
import type { AskedAbout } from './ask-ai';

const user = (over: Partial<AuthUser> = {}): AuthUser => ({ id: 'u1', email: 'person@example.test', name: 'Person', role: 'ADMIN', shopId: null, permissions: [], companyId: 'c1', ...over });
const signIn = (who: AuthUser) => useAuthStore.getState().setSession('access', 'refresh', who);

const INVOICE: AskedAbout = { kind: 'invoice', id: 'i1', title: 'INV-0042', what: 'this invoice' };

/** Signed in, in a saved chat that was asked about a bill, with something half typed and an answer that was not seen. */
function inAChat(): number {
  signIn(user());
  useAssistantStore.getState().openChat('chat-1');
  useAssistantStore.getState().setDraftText('half typed');
  useAssistantStore.getState().askFrom(INVOICE, null);
  useAssistantStore.getState().rememberKey('turn-1', 'key-1', '/invoices/i1');
  useAssistantStore.getState().answered();
  return assistantGeneration();
}

describe('Ask AI: whose chat is on the phone', () => {
  it('stays through a session refresh of the same person in the same workspace', () => {
    const before = inAChat();
    signIn(user());
    expect(useAssistantStore.getState()).toMatchObject({ activeId: 'chat-1', draftText: 'half typed', about: INVOICE, pages: { 'turn-1': '/invoices/i1' }, hasNews: true });
    expect(assistantGeneration()).toBe(before);
  });

  it.each([
    ['another workspace', () => signIn(user({ companyId: 'c2' }))],
    ['another person', () => signIn(user({ id: 'u2' }))],
    ['signing out', () => useAuthStore.getState().clear()],
  ])('is gone after %s, and a late reply is dropped', (_name, change) => {
    const before = inAChat();
    change();
    expect(useAssistantStore.getState()).toMatchObject({ activeId: null, draftText: '', outgoing: null, keys: {}, pages: {}, about: null, from: null, chatPage: 'closed', hasNews: false });
    expect(assistantGeneration()).toBeGreaterThan(before);
  });
});

describe('Ask AI: a question that is stopped', () => {
  const now = () => useAssistantStore.getState();
  const stopped = (typed: string, key: string, isLeftBare: boolean) => {
    now().clear();
    now().stop('key-1', 'What is low?');
    now().setDraftText(typed);
    now().endStop(key, isLeftBare);
    return [now().draftText, now().stopping?.clientKey ?? null];
  };

  it('goes back into the box when nothing was written for it, and never over what is typed there', () => {
    expect(stopped('', 'key-1', true)).toEqual(['What is low?', null]);
    expect(stopped('half typed', 'key-1', true)).toEqual(['half typed', null]);
    expect(stopped('', 'key-1', false)).toEqual(['', null]);
    expect(stopped('', 'another', true)).toEqual(['', 'key-1']);
  });
});

describe('Ask AI: the pages that go out', () => {
  it('are counted for the paper that is sent, and for no other one', () => {
    const now = () => useAssistantStore.getState();
    now().clear();
    now().setSending({ key: 'p1', chatId: null, sent: 0, total: 10, startedAt: 1 });
    now().patchSending('p1', { sent: 4, total: 12 });
    now().patchSending('p2', { sent: 9, total: 9 });
    now().endSending('p2');
    expect(now().sending).toEqual({ key: 'p1', chatId: null, sent: 4, total: 12, startedAt: 1 });
    now().endSending('p1');
    expect(now().sending).toBeNull();
  });
});

describe('Ask AI: the page of the chat and the button on the others', () => {
  const now = () => useAssistantStore.getState();

  it('shows an answer that came while the chat was not in front, until it is looked at', () => {
    now().clear();
    now().setChatPage('front');
    now().answered();
    expect(now().hasNews).toBe(false);
    now().setChatPage('below');
    now().answered();
    expect(now().hasNews).toBe(true);
    now().setChatPage('front');
    expect(now().hasNews).toBe(false);
  });

  it('keeps what it is asked about below another page, and forgets it once it is closed', () => {
    now().clear();
    now().askFrom(INVOICE, null);
    now().setChatPage('front');
    now().setChatPage('below');
    expect(now()).toMatchObject({ chatPage: 'below', about: INVOICE });
    now().setChatPage('closed');
    expect(now()).toMatchObject({ chatPage: 'closed', about: null, from: null });
    // A page that hears too late that it is not in front any more.
    now().setChatPage('below');
    expect(now().chatPage).toBe('closed');
  });

  it('remembers the page of a question, also when it is asked again without one', () => {
    now().clear();
    now().rememberKey('turn-1', 'key-1', '/invoices/i1');
    now().rememberKey('turn-1', 'key-1');
    now().rememberKey('turn-2', 'key-2');
    expect(now()).toMatchObject({ keys: { 'turn-1': 'key-1', 'turn-2': 'key-2' }, pages: { 'turn-1': '/invoices/i1' } });
    expect(now().pages['turn-2']).toBeUndefined();
  });
});
