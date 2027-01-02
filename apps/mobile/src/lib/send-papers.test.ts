/** Papers from the phone to the server, with the box, the rules and the chat store as they are. Only the phone's disk and store, and the server, are made up. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Config = { headers?: Record<string, string>; signal?: AbortSignal; onUploadProgress?: (event: { loaded: number; total?: number }) => void };
const h = vi.hoisted(() => ({
  stored: new Map<string, string>(),
  /** What lies on the phone's disk. */
  files: new Set<string>(),
  isOnline: true,
  keys: 0,
  get: vi.fn<(path: string) => Promise<{ status: number; data: unknown; headers: object }>>(),
  post: vi.fn<(path: string, form: FormData, config: Config) => Promise<{ data: unknown }>>(),
}));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => h.stored.get(key) ?? null,
    setItem: async (key: string, value: string) => void h.stored.set(key, value),
    removeItem: async (key: string) => void h.stored.delete(key),
    getAllKeys: async () => [...h.stored.keys()],
    multiRemove: async (keys: string[]) => keys.forEach((key) => h.stored.delete(key)),
  },
}));
vi.mock('expo-file-system', () => {
  class Entry {
    uri: string;
    constructor(...parts: (string | Entry)[]) {
      this.uri = parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
    }
    get name() {
      return this.uri.split('/').pop() ?? '';
    }
    delete = () => [...h.files].filter((path) => path === this.uri || path.startsWith(`${this.uri}/`)).forEach((path) => h.files.delete(path));
  }
  class Directory extends Entry {
    get exists() {
      return [...h.files].some((path) => path.startsWith(`${this.uri}/`));
    }
    create = () => undefined;
    list = () => [...new Set([...h.files].filter((path) => path.startsWith(`${this.uri}/`)).map((path) => path.slice(this.uri.length + 1).split('/')[0]))].map((name) => new Directory(this, name));
  }
  class File extends Entry {
    get exists() {
      return h.files.has(this.uri);
    }
    get size() {
      return this.exists ? 1000 : 0;
    }
    copy = async (to: File) => {
      if (!this.exists) throw new Error('No such file');
      h.files.add(to.uri);
    };
  }
  return { Directory, File, Paths: { document: 'document', cache: 'cache' } };
});
vi.mock('@/api/client', () => ({ api: { get: h.get, post: h.post } }));
vi.mock('@/lib/network', () => ({ isOnline: () => h.isOnline }));
vi.mock('@/lib/save-key', () => ({ newSaveKey: () => `key-${(h.keys += 1)}` }));

import type { ChatDetail } from '@/lib/assistant';
import { assistantKeys } from '@/lib/assistant-read';
import { PAPER_WORDS } from '@/lib/assistant-words';
import { queryClient } from '@/lib/query-client';
import { forgetTaggedSettings } from '@/lib/settings-tag';
import { onRefusal } from '@/lib/waiting-news';
import { useAssistantStore } from '@/store/assistantStore';
import { useAuthStore, type AuthUser } from '@/store/authStore';
import { useWorkingShopStore } from '@/store/workingShopStore';
import { forgetChat, keepPaper, paperBox, removePapers, sendPaperNow, sendPapers, tidyPapers, type NewPaper } from './send-papers';

const user: AuthUser = { id: 'u1', email: null, name: 'Ravi', role: 'OWNER', shopId: 'main', homeShopId: 'main', companyId: 'A', permissions: [] };
type Turn = { id: string; chatId: string; outcome: string };
type Server = { can: string[]; readsDocuments: boolean; draft: { id: string; type: string; taskNumber: number; chatId: string } | null; usage: string; turns: Map<string, Turn | null>; saysTurns: boolean };
let server: Server;

const question = (turnId: string, outcome: string) => ({ id: `q-${turnId}`, role: 'user', kind: 'attachment', text: 'Attached 2 photos', outcome, turnId, createdAt: new Date().toISOString() });
const chatOf = (key: string) => ({ id: `chat-${key}`, title: 'Bill' });
/** The server takes the paper, and reads it afterwards. */
const waits = (key: string) => {
  server.turns.set(key, { id: `turn-${key}`, chatId: `chat-${key}`, outcome: 'pending' });
  return { data: { data: { kind: 'document', status: 'pending', reply: '', chat: chatOf(key), turnId: `turn-${key}`, userMessage: question(`turn-${key}`, 'pending'), message: null, draft: null } } };
};
/** The server has read it. */
const read = (key: string, status: string) => {
  const outcome = status === 'ok' ? 'complete' : 'failed';
  return { data: { data: { status, chat: chatOf(key), turnId: `turn-${key}`, userMessage: question(`turn-${key}`, outcome), message: { ...question(`turn-${key}`, outcome), id: `a-${key}`, role: 'assistant', kind: 'text', text: 'Read.' }, draft: null } } };
};
const refusal = (status: number, code: string, message = 'Why not.') => Object.assign(new Error('Refused'), { response: { status, data: { success: false, error: { code, message } } } });
const noAnswer = Object.assign(new Error('Network Error'), { isAxiosError: true });

const picked = (...names: string[]) => {
  const uris = names.map((name) => `cache/ImagePicker/${name}.jpg`);
  uris.forEach((uri) => h.files.add(uri));
  return uris.map((uri) => ({ uri, name: 'photo.jpg', type: 'image/jpeg' }));
};
const keep = (over: Partial<NewPaper> = {}) => keepPaper({ photos: picked('one', 'two'), note: '', chatId: null, ...over });
const states = async () => (await paperBox.list()).map(({ key, state }) => [key, state]);
const sentKeys = () => h.post.mock.calls.map(([, form]) => form.get('clientKey'));
/** Lets the waits between two looks pass. */
const pass = async <T>(work: Promise<T>): Promise<T> => {
  const settled = work.then((value) => ({ value }), (error: unknown) => ({ error }));
  await vi.advanceTimersByTimeAsync(60_000);
  const end = await settled;
  if ('error' in end) throw end.error;
  return end.value;
};

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2027-01-10T10:00:00.000Z') });
  h.stored.clear();
  h.files.clear();
  h.isOnline = true;
  h.keys = 0;
  vi.clearAllMocks();
  queryClient.clear();
  forgetTaggedSettings();
  useWorkingShopStore.getState().clear();
  useAssistantStore.getState().clear();
  useAuthStore.getState().setSession('a', 'r', user);
  server = { can: ['paper-jobs', 'ask-about-records'], readsDocuments: true, draft: null, usage: 'ok', turns: new Map(), saysTurns: true };
  h.get.mockImplementation(async (path) => {
    const answer = (data: unknown) => ({ status: 200, data: { data }, headers: {} });
    if (path === '/me/config') return answer({ version: 1, modules: {}, serverCan: server.can });
    if (path === '/assistant/status') return answer({ available: true, readsDocuments: server.readsDocuments });
    if (path === '/assistant/usage') return answer({ percentUsed: 1, state: server.usage, resetsAt: '' });
    if (path === '/assistant/chats') return answer({ chats: [], nextCursor: null, waitingDraft: server.draft });
    const key = path.startsWith('/assistant/photos/progress/') ? (path.split('/').pop() ?? '') : null;
    if (key === null) throw refusal(404, 'NOT_FOUND');
    return answer({ stage: null, ...(server.saysTurns ? { turn: server.turns.get(key) ?? null } : {}) });
  });
  h.post.mockImplementation(async (_path, form) => waits(String(form.get('clientKey'))));
});
afterEach(() => vi.useRealTimers());

describe('a paper that was photographed', () => {
  it('without a signal is kept with its pages, goes once as one paper, and leaves the phone when it is read', async () => {
    h.isOnline = false;
    await keep({ note: ' From Kumar ', page: '/purchase-orders/p1' });
    await expect(pass(sendPapers())).rejects.toThrow(PAPER_WORDS.offline);
    expect([...h.files].sort()).toEqual(['document/papers/key-1/page-1.jpg', 'document/papers/key-1/page-2.jpg']);
    h.isOnline = true;
    await pass(Promise.all([sendPapers(), sendPapers()]));
    await pass(sendPapers());
    expect(h.post).toHaveBeenCalledTimes(1);
    const [path, form, config] = h.post.mock.calls[0];
    expect([path, form.getAll('files').length, form.get('message'), form.get('page'), form.get('background'), form.get('chatId')]).toEqual(['/assistant/photos', 2, 'From Kumar', '/purchase-orders/p1', 'true', null]);
    expect(config.headers?.['X-Shop-Id']).toBe('none');
    expect(await paperBox.list()).toMatchObject([{ key: 'key-1', state: 'reading', turnId: 'turn-key-1', chatId: 'chat-key-1' }]);
    // The chat it started is open, with the question in it.
    expect(useAssistantStore.getState()).toMatchObject({ activeId: 'chat-key-1', sending: null });
    expect(queryClient.getQueryData<ChatDetail>(assistantKeys.chat('A', 'chat-key-1'))?.messages.map(({ turnId }) => turnId)).toEqual(['turn-key-1']);

    server.turns.set('key-1', { id: 'turn-key-1', chatId: 'chat-key-1', outcome: 'complete' });
    await pass(sendPapers());
    expect([await states(), h.files.size]).toEqual([[], 0]);
    expect(useAssistantStore.getState().hasNews).toBe(true);
  });

  it('is one paper, however often the page that knows its key hands it over', async () => {
    const photos = picked('one');
    await Promise.all([keep({ photos, key: 'shared-1' }), keep({ photos, key: 'shared-1' })]);
    await keep({ photos: picked('one'), key: 'shared-2' });
    expect(await states()).toEqual([['shared-1', 'waiting'], ['shared-2', 'waiting']]);
  });

  it('asks the server for nothing while there is none', async () => {
    await pass(sendPapers());
    expect(h.get).not.toHaveBeenCalled();
  });

  it('is not sent again when its answer was lost and the server has it', async () => {
    await keep();
    h.post.mockImplementation(async (_path, form) => {
      const key = String(form.get('clientKey'));
      server.turns.set(key, { id: 't', chatId: 'c', outcome: 'pending' });
      throw noAnswer;
    });
    await pass(sendPapers());
    expect([h.post.mock.calls.length, await states()]).toEqual([1, [['key-1', 'reading']]]);
    // The new chat was empty: now it is the one that the paper has started.
    expect(useAssistantStore.getState().activeId).toBe('c');
  });

  it('leaves the chat open that somebody has gone to meanwhile, and is known to be in another one', async () => {
    await keep();
    useAssistantStore.getState().openChat('another');
    await pass(sendPapers());
    expect([useAssistantStore.getState().activeId, (await paperBox.list())[0].chatId]).toEqual(['another', 'chat-key-1']);
  });

  it('is sent again under its key when the server has nothing, and after a restart of the app it is asked first', async () => {
    await keep();
    h.post.mockRejectedValueOnce(noAnswer);
    await pass(sendPapers());
    expect([sentKeys(), await states()]).toEqual([['key-1', 'key-1'], [['key-1', 'reading']]]);

    await paperBox.set('key-1', { state: 'waiting', unanswered: true });
    server.turns.set('key-1', { id: 'turn-key-1', chatId: 'chat-key-1', outcome: 'pending' });
    await pass(sendPapers());
    expect(h.post).toHaveBeenCalledTimes(2);
  });

  it('is begun anew when nothing of it has moved for a minute', async () => {
    await keep();
    h.post.mockImplementationOnce((_path, _form, { signal }) => new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(noAnswer))));
    const sending = sendPapers();
    await vi.advanceTimersByTimeAsync(59_000);
    expect(h.post).toHaveBeenCalledTimes(1);
    await pass(sending);
    expect([sentKeys(), await states()]).toEqual([['key-1', 'key-1'], [['key-1', 'reading']]]);
  });

  it('is not given up because it takes long', async () => {
    await keep();
    let isHalted = false;
    h.post.mockImplementationOnce((_path, form, { signal, onUploadProgress }) => new Promise((resolve, reject) => {
      signal?.addEventListener('abort', () => {
        isHalted = true;
        reject(noAnswer);
      });
      for (let minute = 0; minute < 8; minute += 1) setTimeout(() => onUploadProgress?.({ loaded: minute + 1, total: 10 }), minute * 50_000);
      setTimeout(() => resolve(waits(String(form.get('clientKey')))), 8 * 50_000);
    }));
    const sending = sendPapers();
    await vi.advanceTimersByTimeAsync(350_000);
    expect([isHalted, useAssistantStore.getState().sending?.sent]).toEqual([false, 8]);
    await pass(sending);
    expect([isHalted, await states()]).toEqual([false, [['key-1', 'reading']]]);
  });
});

describe('what stands in the way of a paper', () => {
  it('is another one that is read, and the draft that came of it', async () => {
    await keep();
    await keep();
    await pass(sendPapers());
    await pass(sendPapers());
    expect(sentKeys()).toEqual(['key-1']);
    server.turns.set('key-1', { id: 'turn-key-1', chatId: 'chat-key-1', outcome: 'complete' });
    server.draft = { id: 'd1', type: 'reading.po', taskNumber: 421, chatId: 'chat-key-1' };
    await pass(sendPapers());
    expect([sentKeys(), await states()]).toEqual([['key-1'], [['key-2', 'waiting']]]);
    await pass(sendPaperNow('key-2', { over: 'd1' }));
    expect(sentKeys()).toEqual(['key-1', 'key-2']);
  });

  it('is a draft that was made after the person had said yes to another one', async () => {
    await keep({ over: 'd1' });
    server.draft = { id: 'd2', type: 'reading.po', taskNumber: 430, chatId: 'c' };
    await pass(sendPapers());
    expect(h.post).not.toHaveBeenCalled();
  });

  it('is photo reading that is off, and an allowance that is used up', async () => {
    await keep();
    server.readsDocuments = false;
    await pass(sendPapers());
    server.readsDocuments = true;
    server.usage = 'reached';
    queryClient.clear();
    await pass(sendPapers());
    expect(h.post).not.toHaveBeenCalled();
  });

  it('is a day that has passed, until the person wants it', async () => {
    await keep();
    vi.setSystemTime(Date.now() + 24 * 60 * 60_000);
    await pass(sendPapers());
    expect(h.post).not.toHaveBeenCalled();
    await pass(sendPaperNow('key-1'));
    expect(h.post).toHaveBeenCalledTimes(1);
  });

  it('is no longer one that was deleted while its pages went out', async () => {
    await keep();
    vi.setSystemTime(Date.now() + 1);
    await keep();
    h.post.mockImplementationOnce((_path, _form, { signal }) => new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(noAnswer))));
    const sending = sendPapers();
    await vi.advanceTimersByTimeAsync(1_000);
    await removePapers(({ key }) => key === 'key-1');
    await pass(sending);
    expect([sentKeys(), await states()]).toEqual([['key-1', 'key-2'], [['key-2', 'reading']]]);
  });

  it('is another company that is open', async () => {
    await keep();
    useAuthStore.getState().setSession('a', 'r', { ...user, companyId: 'B' });
    await pass(sendPapers());
    expect([h.post.mock.calls.length, (await states()).length]).toEqual([0, 1]);
  });
});

describe('a paper that the server does not take, or cannot read', () => {
  it('keeps what the server said, tells it once, and does not go again by itself', async () => {
    const told: string[] = [];
    const stop = onRefusal((words) => void told.push(words));
    await keep();
    h.post.mockRejectedValue(refusal(400, 'UNSUPPORTED_FILE_TYPE', 'Send photos.'));
    await pass(sendPapers());
    await pass(sendPapers());
    stop();
    expect([h.post.mock.calls.length, told, await paperBox.list()]).toEqual([1, [PAPER_WORDS.refusedNews], [expect.objectContaining({ state: 'refused', problem: 'Send photos.' })]]);
  });

  it('starts a new chat when its chat is gone, and goes when it was deleted with that one', async () => {
    await keep({ chatId: 'old' });
    h.post.mockRejectedValueOnce(refusal(404, 'CHAT_NOT_FOUND'));
    await pass(sendPapers());
    expect(h.post.mock.calls.map(([, form]) => form.get('chatId'))).toEqual(['old', null]);
    await paperBox.removeWhere(() => true);

    await keep();
    h.post.mockClear();
    h.post.mockRejectedValue(refusal(404, 'CHAT_NOT_FOUND'));
    await pass(sendPapers());
    expect([h.post.mock.calls.length, await states(), h.files.size]).toEqual([1, [], 0]);
  });

  it('keeps its pages when it was not read, and "Try again" sends them under the same key', async () => {
    await keep();
    await pass(sendPapers());
    server.turns.set('key-1', { id: 'turn-key-1', chatId: 'chat-key-1', outcome: 'failed' });
    await pass(sendPapers());
    expect([await states(), h.files.size, h.post.mock.calls.length]).toEqual([[['key-1', 'failed']], 2, 1]);
    await pass(sendPaperNow('key-1'));
    expect([sentKeys(), await states()]).toEqual([['key-1', 'key-1'], [['key-1', 'reading']]]);
  });

  it('is sent once more when the answer to "Try again" was lost, as the server still says what became of the first time', async () => {
    await keep();
    await pass(sendPapers());
    server.turns.set('key-1', { id: 'turn-key-1', chatId: 'chat-key-1', outcome: 'failed' });
    await pass(sendPapers());
    h.post.mockRejectedValueOnce(noAnswer);
    await pass(sendPaperNow('key-1'));
    expect([sentKeys(), await states()]).toEqual([['key-1', 'key-1', 'key-1'], [['key-1', 'reading']]]);
    // And no more than that.
    server.turns.set('key-1', { id: 'turn-key-1', chatId: 'chat-key-1', outcome: 'failed' });
    await pass(sendPapers());
    h.post.mockClear();
    h.post.mockRejectedValue(noAnswer);
    await pass(sendPaperNow('key-1'));
    expect([h.post.mock.calls.length, await states()]).toEqual([2, [['key-1', 'failed']]]);
  });

  it('is not read a third time by itself: after a restart of the app it is not known which time the server speaks of', async () => {
    await keep();
    await paperBox.set('key-1', { state: 'waiting', isWanted: true, isAgain: true, unanswered: true });
    server.turns.set('key-1', { id: 'turn-key-1', chatId: 'chat-key-1', outcome: 'failed' });
    await pass(sendPapers());
    expect([h.post.mock.calls.length, await states()]).toEqual([0, [['key-1', 'failed']]]);
  });

  it('is not said to be on the server when that refused it', async () => {
    await keep();
    h.post.mockRejectedValue(refusal(400, 'TOO_MANY_PAGES'));
    await pass(sendPapers());
    expect((await paperBox.list())[0].unanswered).toBeUndefined();
  });

  it('goes with its chat, and one that is not sent yet stays', async () => {
    await keep({ chatId: 'c' });
    await keep({ chatId: 'c' });
    await keep({ chatId: 'other' });
    await paperBox.set('key-1', { state: 'failed' });
    await paperBox.set('key-3', { state: 'failed' });
    await forgetChat('c');
    expect(await states()).toEqual([['key-2', 'waiting'], ['key-3', 'failed']]);
  });

  it('stops trying after a while when the server is in trouble', async () => {
    await keep();
    h.post.mockRejectedValue(refusal(500, 'INTERNAL'));
    for (let time = 0; time < 5; time += 1) await pass(sendPapers()).catch(() => undefined);
    expect([h.post.mock.calls.length, await states()]).toEqual([3, [['key-1', 'refused']]]);
  });
});

describe('with an older server', () => {
  it('sends only what it knows, and takes the whole answer', async () => {
    server.can = [];
    server.saysTurns = false;
    await keep({ page: '/invoices/i1' });
    h.post.mockImplementation(async (_path, form) => read(String(form.get('clientKey')), 'ok'));
    await pass(sendPapers());
    const [, form] = h.post.mock.calls[0];
    expect([form.get('background'), form.get('page')]).toEqual([null, null]);
    expect([await states(), h.files.size]).toEqual([[], 0]);
    expect(queryClient.getQueryData<ChatDetail>(assistantKeys.chat('A', 'chat-key-1'))?.messages).toHaveLength(2);
  });

  it('keeps the pages of one that it could not read', async () => {
    server.can = [];
    await keep();
    h.post.mockImplementation(async (_path, form) => read(String(form.get('clientKey')), 'failure'));
    await pass(sendPapers());
    expect([await states(), h.files.size]).toEqual([[['key-1', 'failed']], 2]);
  });

  it('sends no other one while that still reads the first', async () => {
    server.can = [];
    server.saysTurns = false;
    await keep();
    vi.setSystemTime(Date.now() + 1);
    await keep();
    h.post.mockRejectedValue(refusal(409, 'TURN_IN_PROGRESS', 'That file is still being read.'));
    await expect(pass(sendPapers())).rejects.toThrow();
    expect([sentKeys(), await states()]).toEqual([['key-1'], [['key-1', 'waiting'], ['key-2', 'waiting']]]);
  });
});

describe('somebody who leaves', () => {
  it('stops the pages that go out when they have them deleted', async () => {
    await keep();
    h.post.mockImplementation((_path, _form, { signal }) => new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(noAnswer))));
    const sending = sendPapers();
    await vi.advanceTimersByTimeAsync(1_000);
    useAuthStore.getState().clear();
    await removePapers(({ owner }) => owner === 'u1:A');
    expect(h.post.mock.calls[0][2].signal?.aborted).toBe(true);
    await pass(sending);
    expect([h.post.mock.calls.length, await states(), h.files.size]).toEqual([1, [], 0]);
  });

  it('sends nothing into the company that they open while it is written down that a paper goes', async () => {
    await keep();
    const write = h.stored.set.bind(h.stored);
    const spy = vi.spyOn(h.stored, 'set').mockImplementation((key, value) => {
      if (value.includes('"unanswered":true')) useAuthStore.getState().setSession('a', 'r', { ...user, companyId: 'B' });
      return write(key, value);
    });
    await pass(sendPapers());
    spy.mockRestore();
    const [paper] = await paperBox.list();
    expect([h.post.mock.calls.length, paper.state, paper.unanswered]).toEqual([0, 'waiting', undefined]);
  });

  it('leaves no page behind when the server takes the paper after they have signed out', async () => {
    await keep();
    h.post.mockImplementationOnce(async (_path, form) => {
      useAuthStore.getState().clear();
      return waits(String(form.get('clientKey')));
    });
    await pass(sendPapers());
    expect([await states(), h.files.size, useAssistantStore.getState().activeId]).toEqual([[], 0, null]);
  });

  it('finds pages that were left behind gone when the app starts again', async () => {
    await keep();
    ['document/papers/gone/photo.jpg', 'cache/DocumentScanner/a.jpg'].forEach((path) => h.files.add(path));
    await tidyPapers();
    expect([...h.files].sort()).toEqual(['document/papers/key-1/page-1.jpg', 'document/papers/key-1/page-2.jpg']);
  });
});
