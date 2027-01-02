/** The one list of what waits, with the queues and the papers as they are. Only the store and the disk of the phone, and the server, are made up. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Sent = { headers?: Record<string, string>; method?: string; url?: string };
const mocks = vi.hoisted(() => ({
  stored: new Map<string, string>(),
  /** The folders that were taken off the phone's disk. */
  deleted: [] as string[],
  get: vi.fn<(path: string, config?: Sent) => Promise<{ status: number; data: unknown; headers: object }>>(),
  post: vi.fn<(path: string, body?: unknown, config?: Sent) => Promise<{ data: unknown }>>(),
  request: vi.fn<(sent: Sent) => Promise<{ data: unknown }>>(),
}));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => mocks.stored.get(key) ?? null,
    setItem: async (key: string, value: string) => void mocks.stored.set(key, value),
    removeItem: async (key: string) => void mocks.stored.delete(key),
    getAllKeys: async () => [...mocks.stored.keys()],
  },
}));
vi.mock('expo-file-system', () => {
  class Directory {
    exists = true;
    private readonly path: string;
    constructor(...parts: string[]) {
      this.path = parts.join('/');
    }
    delete = () => void mocks.deleted.push(this.path);
  }
  return { Directory, File: class {}, Paths: { document: 'document', cache: 'cache' } };
});
vi.mock('@/api/client', () => ({ api: { get: mocks.get, post: mocks.post, request: mocks.request } }));
vi.mock('@/lib/network', () => ({ isOnline: () => true }));
vi.mock('@/lib/save-key', () => ({ newSaveKey: () => 'a-new-key' }));

import { heldWords, removedAtSignOut, type UnsentChoice } from '@/lib/auth/sign-out-rules';
import { crmSteps } from '@/lib/crm/send-steps';
import { ownerOf, type Step } from '@/lib/crm/steps';
import { moduleStamp, type OfflineOperation } from '@/lib/offline-queue';
import { ownerOf as paperOwner, type Paper } from '@/lib/paper-box';
import { queryClient } from '@/lib/query-client';
import { onRefusal } from '@/lib/waiting-news';
import { countedText, waitingText } from '@/lib/waiting-rules';
import { useAuthStore, type AuthUser } from '@/store/authStore';
import { useWorkingShopStore } from '@/store/workingShopStore';
import { readWaiting, removeWaiting, sendAllThatWaits, WAITING_KINDS } from './waiting-work';

const user: AuthUser = { id: 'u1', email: null, name: 'Ravi', role: 'OWNER', shopId: 'main', homeShopId: 'main', companyId: 'A', permissions: [] };
const on = { usable: true, label: '', config: {} };
const settings = { version: 7, modules: { 'goods-receipts': on, crm: on } };
const receipt = (id: string, companyId = 'A'): OfflineOperation => ({
  id, owner: 'u1:main', companyId, shopId: 'main', path: '/goods-receipts', payload: { supplierName: 'Sri Traders', items: [{ productId: 'p1', quantity: 2 }] }, state: 'pending', stamp: 'module', config: moduleStamp(settings, '/goods-receipts'), rulesOf: 'main',
});
const lead = (id: string, companyId = 'A'): Step => ({ id, owner: ownerOf('u1', companyId), companyId, kind: 'lead', about: 'Meena', method: 'post', path: '/crm/leads', body: { name: 'Meena' }, savedAt: 1, state: 'pending' });
const paper = (key: string, state: Paper['state'] = 'waiting', userId = 'u1'): Paper => ({ key, owner: paperOwner(userId, 'A'), companyId: 'A', shopId: null, chatId: null, note: '', pages: [], takenAt: Date.now(), state });
/** What lies on the phone as the app opens. */
const keep = (documents: unknown[], steps: unknown[]) => {
  mocks.stored.set('warehouse-intents-v1', JSON.stringify(documents));
  mocks.stored.set('crm-steps-v1', JSON.stringify(steps));
};
const noAnswer = Object.assign(new Error('Network Error'), { isAxiosError: true });

beforeEach(() => {
  mocks.stored.clear();
  mocks.deleted = [];
  vi.clearAllMocks();
  queryClient.clear();
  useWorkingShopStore.getState().clear();
  useAuthStore.getState().setSession('a', 'r', user);
  mocks.get.mockImplementation(async () => ({ status: 200, data: { data: settings }, headers: {} }));
  mocks.post.mockImplementation(async () => ({ data: { data: { id: 'doc-1', grNumber: 'GR-1' } } }));
  mocks.request.mockImplementation(async () => ({ data: { data: { id: 'l1' } } }));
});

describe('a lead that waits', () => {
  it('is counted with the receipts on Home, on the page, at the sign-out and in the choice of a company', async () => {
    keep([receipt('r1')], [lead('s1'), lead('s2', 'B')]);
    const work = await readWaiting('u1', 'A');
    expect(countedText(work.here)).toBe('1 document and 1 thing from the CRM');
    expect(waitingText(work)).toBe('1 document and 1 thing from the CRM not sent yet.');
    expect(heldWords({ all: work.all, unconfirmed: 0 })).toBe('1 document and 2 things from the CRM not sent yet');
    expect([work.byCompany, work.elsewhere]).toEqual([{ A: 2, B: 1 }, 1]);
  });

  it('is counted also when the documents cannot be read', async () => {
    keep([], [lead('s1')]);
    mocks.stored.set('warehouse-intents-v1', 'broken');
    expect(await readWaiting('u1', 'A')).toMatchObject({ here: [{ id: 'crm', count: 1 }], isWhole: false });
  });
});

describe('sending all that waits', () => {
  it('sends each of every kind once, also what an earlier build has left on the phone', async () => {
    const before = { ...receipt('old'), state: 'done', documentId: 'doc-0', result: { success: true, data: { id: 'doc-0', grNumber: 'GR-0' } } };
    keep([before, receipt('r1'), receipt('theirs', 'B')], [lead('s1')]);
    await sendAllThatWaits();
    await sendAllThatWaits();
    expect(mocks.post.mock.calls.map(([path, body, config]) => [path, body, config?.headers?.['X-Idempotency-Key']])).toEqual([['/goods-receipts', receipt('r1').payload, 'r1']]);
    expect(mocks.request.mock.calls.map(([{ url, headers }]) => [url, headers?.['X-Idempotency-Key']])).toEqual([['/crm/leads', 's1']]);
    expect(await readWaiting('u1', 'A')).toMatchObject({ here: [], elsewhere: 1, isWhole: true });
  });

  it('sends the one kind also when the other cannot be sent, and says why', async () => {
    keep([receipt('r1')], [lead('s1')]);
    mocks.request.mockRejectedValue(noAnswer);
    const problem = new Error('The settings cannot be read');
    const documents = vi.spyOn(WAITING_KINDS[0], 'send').mockRejectedValueOnce(problem);
    await expect(sendAllThatWaits()).rejects.toBe(problem);
    expect(mocks.request).toHaveBeenCalledTimes(1);
    documents.mockRestore();
    await sendAllThatWaits();
    expect(mocks.post).toHaveBeenCalledTimes(1);
    expect(await readWaiting('u1', 'A')).toMatchObject({ here: [{ id: 'crm', count: 1 }], maybeThere: 1 });
  });

  it('tells once of a lead that was refused, and sends it no second time by itself', async () => {
    const told: string[] = [];
    const stop = onRefusal((words) => void told.push(words));
    keep([], [lead('s1')]);
    mocks.request.mockRejectedValue(Object.assign(new Error('Request failed'), { response: { status: 400, data: { error: { message: 'Check the number' } } } }));
    await sendAllThatWaits();
    await sendAllThatWaits();
    stop();
    expect(told).toEqual(['“New lead: Meena” was not accepted.']);
    expect(mocks.request).toHaveBeenCalledTimes(1);
  });

  it('asks the server for nothing while nothing waits', async () => {
    keep([receipt('theirs', 'B')], []);
    await sendAllThatWaits();
    expect([mocks.get, mocks.post, mocks.request].map((asked) => asked.mock.calls.length)).toEqual([0, 0, 0]);
  });
});

describe('at the sign-out', () => {
  it.each([['keep', 1], ['delete', 0]] as const)('what waits of every kind is treated alike (%s), and that of somebody else stays', async (choice, left) => {
    keep([receipt('r1'), { ...receipt('sent'), state: 'done' }, { ...receipt('hers'), owner: 'u2:main' }], [lead('s1'), { ...lead('hers'), owner: ownerOf('u2', 'A') }]);
    await removeWaiting((row) => removedAtSignOut(row, 'u1', choice));
    const counts = async (userId: string) => (await readWaiting(userId, 'A')).all.map(({ count }) => count);
    expect([await counts('u1'), await counts('u2')]).toEqual([left ? [1, 1] : [], [1, 1]]);
    expect((await crmSteps.list()).length).toBe(1 + left);
  });

  const PAPERS: { choice: UnsentChoice; left: string[]; gone: string[] }[] = [
    { choice: 'keep', left: ['waits'], gone: ['document/papers/read'] },
    { choice: 'delete', left: [], gone: ['document/papers/waits', 'document/papers/read'] },
  ];
  it.each(PAPERS)('a paper for Ask AI is asked about while it waits, and its pages go with it ($choice)', async ({ choice, left, gone }) => {
    mocks.stored.set('ai-papers-v1', JSON.stringify([paper('waits'), paper('read', 'reading'), paper('hers', 'reading', 'u2')]));
    expect(heldWords({ all: (await readWaiting('u1', 'A')).all, unconfirmed: 0 })).toBe('1 paper for Ask AI not sent yet');
    await removeWaiting((row) => removedAtSignOut(row, 'u1', choice));
    const keys = (JSON.parse(mocks.stored.get('ai-papers-v1') ?? '[]') as Paper[]).map(({ key }) => key);
    expect([keys, mocks.deleted]).toEqual([[...left, 'hers'], gone]);
  });
});
