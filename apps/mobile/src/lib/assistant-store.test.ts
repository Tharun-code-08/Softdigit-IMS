import { describe, expect, it } from 'vitest';
import { assistantGeneration, useAssistantStore } from '@/store/assistantStore';
import { useAuthStore, type AuthUser } from '@/store/authStore';

const user = (over: Partial<AuthUser> = {}): AuthUser => ({ id: 'u1', email: 'person@example.test', name: 'Person', role: 'ADMIN', shopId: null, permissions: [], companyId: 'c1', ...over });
const signIn = (who: AuthUser) => useAuthStore.getState().setSession('access', 'refresh', who);

/** Signed in, in a saved chat, with something half typed. */
function inAChat(): number {
  signIn(user());
  useAssistantStore.getState().openChat('chat-1');
  useAssistantStore.getState().setDraftText('half typed');
  return assistantGeneration();
}

describe('Ask AI: whose chat is on the phone', () => {
  it('stays through a session refresh of the same person in the same workspace', () => {
    const before = inAChat();
    signIn(user());
    expect(useAssistantStore.getState()).toMatchObject({ activeId: 'chat-1', draftText: 'half typed' });
    expect(assistantGeneration()).toBe(before);
  });

  it.each([
    ['another workspace', () => signIn(user({ companyId: 'c2' }))],
    ['another person', () => signIn(user({ id: 'u2' }))],
    ['signing out', () => useAuthStore.getState().clear()],
  ])('is gone after %s, and a late reply is dropped', (_name, change) => {
    const before = inAChat();
    change();
    expect(useAssistantStore.getState()).toMatchObject({ activeId: null, draftText: '', outgoing: null, keys: {} });
    expect(assistantGeneration()).toBeGreaterThan(before);
  });
});
