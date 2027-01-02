import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ push: vi.fn(), navigate: vi.fn(), dismissTo: vi.fn(), replace: vi.fn() }));
vi.mock('expo-router', () => ({ router: h }));

import { useAssistantStore } from '@/store/assistantStore';
import { useLockStore } from '@/store/lockStore';
import type { AskedAbout } from './ask-ai';
import { chatInFront, goOnInChat, openAskAi, openNoticed } from './open-ask-ai';

const INVOICE: AskedAbout = { kind: 'invoice', id: 'i1', title: 'INV-0042', what: 'this invoice' };
const went = () => [h.push, h.navigate, h.dismissTo].map(({ mock }) => mock.calls.flat());

beforeEach(() => {
  vi.clearAllMocks();
  useAssistantStore.getState().clear();
});

describe('opening the chat', () => {
  it('says what it was opened from, and names no record in the address', () => {
    openAskAi({ about: INVOICE });
    expect(useAssistantStore.getState()).toMatchObject({ about: INVOICE, from: null });
    expect(went()).toEqual([[], ['/assistant'], []]);
  });

  it('goes back to the chat that lies below the record, and asks about that one next', () => {
    const { setChatPage } = useAssistantStore.getState();
    openAskAi({ from: '/invoices' });
    setChatPage('front');
    setChatPage('below');
    openAskAi({ about: INVOICE });
    expect(useAssistantStore.getState()).toMatchObject({ about: INVOICE, from: null });
    expect(went()).toEqual([[], ['/assistant'], ['/assistant']]);
  });
});

describe('going on in the chat from a page that is done with', () => {
  it('starts a new one in the place of that page', () => {
    useAssistantStore.getState().askFrom(INVOICE, null);
    useAssistantStore.getState().openChat('chat-1');
    goOnInChat(null);
    expect(useAssistantStore.getState()).toMatchObject({ activeId: null, resumed: true, about: null });
    expect([went(), h.replace.mock.calls.flat()]).toEqual([[[], [], []], ['/assistant']]);
  });

  it('goes back to the chat that lies below, as there is one page for it', () => {
    useAssistantStore.getState().setChatPage('front');
    useAssistantStore.getState().setChatPage('below');
    goOnInChat('chat-2');
    expect(useAssistantStore.getState().activeId).toBe('chat-2');
    expect([went(), h.replace.mock.calls.flat()]).toEqual([[[], [], ['/assistant']], []]);
  });
});

describe('opening what a notification leads to', () => {
  it('opens the chat it names in the one page of the chat, without the record of another one', () => {
    useAssistantStore.getState().askFrom(INVOICE, null);
    openNoticed('/assistant?chat=chat-1');
    expect(useAssistantStore.getState()).toMatchObject({ activeId: 'chat-1', resumed: true, about: null });
    expect(went()).toEqual([[], ['/assistant'], []]);
  });

  it('goes back to nothing while the chat is in front: a switch of company can have closed it just before', () => {
    useAssistantStore.getState().setChatPage('front');
    openNoticed('/assistant?chat=chat-2');
    expect(useAssistantStore.getState().activeId).toBe('chat-2');
    expect(went()).toEqual([[], ['/assistant'], []]);
  });

  it('goes to the chat as it is for papers that wait, and to no second page of it', () => {
    useAssistantStore.getState().openChat('chat-1');
    useAssistantStore.getState().setChatPage('front');
    useAssistantStore.getState().setChatPage('below');
    openNoticed('/assistant');
    expect(useAssistantStore.getState().activeId).toBe('chat-1');
    expect(went()).toEqual([[], [], ['/assistant']]);
  });

  it('opens anything else over the page in front, and leaves the chat alone', () => {
    useAssistantStore.getState().openChat('chat-1');
    openNoticed('/low-stock?shop=s1');
    expect(useAssistantStore.getState().activeId).toBe('chat-1');
    expect(went()).toEqual([['/low-stock?shop=s1'], [], []]);
  });
});

describe('the chat in front', () => {
  it('is the saved one that is on the screen, and none under the app lock', () => {
    const { openChat, setChatPage } = useAssistantStore.getState();
    useLockStore.getState().unlock();
    openChat('chat-1');
    expect(chatInFront()).toBeNull();
    setChatPage('front');
    expect(chatInFront()).toEqual({ chatId: 'chat-1', companyId: null });
    useLockStore.setState({ locked: true, canLock: true, settings: { ...useLockStore.getState().settings, enabled: true } });
    expect(chatInFront()).toBeNull();
    useLockStore.getState().unlock();
    openChat(null);
    expect(chatInFront()).toBeNull();
  });
});
