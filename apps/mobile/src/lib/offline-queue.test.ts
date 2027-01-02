import { describe, expect, it, vi } from 'vitest';
import { NotSentError } from '@/lib/errors';
import { textBytes } from '@/lib/text-mark';
import {
  aboutOf,
  configFingerprint,
  moduleStamp,
  MOST_BYTES,
  numberOf,
  OfflineQueue,
  rowsOf,
  rulesShop,
  rulesToSaveUnder,
  sameRules,
  TOO_MUCH_WORDS,
  visibleRows,
  type OfflineOperation,
  type QueueIo,
} from './offline-queue';

const config = (over: Record<string, unknown> = {}) => ({
  version: 3,
  modules: {
    'goods-issues': { usable: true, config: {} },
    'goods-receipts': { usable: true, config: {} },
  },
  ...over,
});

/** The settings are as they were, in every shop. */
const today = () => config();

const intent = (id = 'key', over: Partial<OfflineOperation> = {}): OfflineOperation => ({
  id,
  owner: 'a:shop',
  companyId: 'c1',
  shopId: 'shop',
  config: moduleStamp(config(), '/goods-issues'),
  stamp: 'module',
  path: '/goods-issues',
  payload: { items: [{ quantity: 2 }] },
  state: 'pending',
  ...over,
});

function setup() {
  const data = new Map<string, string>();
  const storage = { getItem: async (key: string) => data.get(key) ?? null, setItem: async (key: string, value: string) => { data.set(key, value); } };
  return { queue: new OfflineQueue(storage, 'q'), storage };
}

const mine = rowsOf('a', 'c1');
const answer = { success: true, data: { id: 'doc-1', giNumber: 'GI-1' } };
const io = (over: Partial<QueueIo> = {}): QueueIo => ({ create: async () => answer, post: async () => undefined, isPosted: async () => false, ...over });
const refuses = (status: number, message: string, code?: string, details?: unknown) => async () => {
  throw Object.assign(new Error(`Request failed with status code ${status}`), { response: { status, data: { error: { code, message, details } } } });
};
const noAnswer = async () => {
  throw Object.assign(new Error('Network Error'), { isAxiosError: true });
};

describe('durable warehouse intent queue', () => {
  it('queues a deleted document anew when it is saved again under its key', async () => {
    const { queue } = setup();
    await queue.enqueue(intent('key', { state: 'done', discardedAt: Date.now() }));
    await queue.enqueue(intent('key'));
    expect(await queue.list()).toEqual([intent('key')]);
    await expect(queue.enqueue(intent('key'))).rejects.toThrow('already queued');
  });

  it('takes the latest choice of posting only while the document is not saved', async () => {
    const { queue } = setup();
    await queue.enqueue(intent('waiting', { post: true }));
    await queue.enqueue(intent('saved', { post: true, documentId: 'doc-1' }));
    expect(await queue.put(intent('waiting', { post: false }), mine)).toBe(true);
    expect(await queue.put(intent('saved', { post: false }), mine)).toBe(true);
    expect((await queue.list()).map((row) => [row.id, row.post])).toEqual([['waiting', false], ['saved', true]]);
  });

  it('adds one row for two saves of a document made at once, and changes nothing for other contents under its key', async () => {
    const { queue } = setup();
    // "Save as Draft", then "Save & Post" before the first is written.
    const both = [queue.put(intent('key', { post: false }), mine), queue.put(intent('key', { post: true }), mine)];
    expect(await Promise.all(both)).toEqual([true, true]);
    expect((await queue.list()).map((row) => [row.id, row.post])).toEqual([['key', true]]);
    expect(await queue.put(intent('key', { payload: { items: [] }, post: false }), mine)).toBe(false);
    expect((await queue.list()).map((row) => [row.id, row.post])).toEqual([['key', true]]);
  });

  it('takes every matching row off at sign-out, a saved one that still waits to be posted included', async () => {
    const { queue } = setup();
    await queue.enqueue(intent('waiting'));
    await queue.enqueue(intent('saved', { documentId: 'doc-1', post: true }));
    await queue.enqueue(intent('theirs', { owner: 'b:shop' }));
    expect(await queue.removeWhere((row) => row.owner.startsWith('a:'))).toBe(2);
    expect((await queue.list()).map((row) => row.id)).toEqual(['theirs']);
  });

  it('bounds completed history while preserving unresolved operations', async () => {
    const { queue, storage } = setup();
    await storage.setItem('q', JSON.stringify([intent('pending'), ...Array.from({ length: 500 }, (_, i) => intent(String(i), { state: 'done' }))]));
    await queue.enqueue(intent('new'));
    expect((await queue.list()).filter((row) => row.state === 'done')).toHaveLength(50);
    expect((await queue.list()).filter((row) => row.state === 'pending').map((row) => row.id)).toEqual(['pending', 'new']);
  });

  it('retains an uncertain request after restart and retries with the same key', async () => {
    const { queue, storage } = setup();
    await queue.enqueue(intent());
    await queue.sync(mine, today, io({ create: noAnswer }));
    const restarted = new OfflineQueue(storage, 'q');
    const sent: string[] = [];
    await restarted.sync(mine, today, io({ create: async (row) => { sent.push(row.id); return answer; } }));
    expect(sent).toEqual(['key']);
    expect((await restarted.list())[0]).toMatchObject({ state: 'done', documentId: 'doc-1', documentNumber: 'GI-1' });
  });

  it('posts once, after saving, when posting was asked for', async () => {
    const { queue } = setup();
    await queue.enqueue(intent('key', { post: true }));
    const posted: string[] = [];
    await queue.sync(mine, today, io({ post: async (row) => { posted.push(row.documentId ?? ''); } }));
    await queue.sync(mine, today, io({ post: async () => { throw new Error('Must not post again'); } }));
    expect(posted).toEqual(['doc-1']);
    expect((await queue.list())[0]).toMatchObject({ state: 'done', posted: true });
  });

  it('keeps only the post to do when the save worked and the post got no answer', async () => {
    const { queue } = setup();
    await queue.enqueue(intent('key', { post: true }));
    let creates = 0;
    const create = async () => { creates += 1; return answer; };
    await queue.sync(mine, today, io({ create, post: noAnswer }));
    expect((await queue.list())[0]).toMatchObject({ state: 'pending', documentId: 'doc-1' });
    await queue.sync(mine, today, io({ create }));
    expect(creates).toBe(1);
    expect((await queue.list())[0]).toMatchObject({ state: 'done', posted: true });
  });

  it('says why a saved document was not posted, and leaves it a draft', async () => {
    const { queue } = setup();
    await queue.enqueue(intent('key', { post: true }));
    await queue.sync(mine, today, io({ post: refuses(400, 'Only 1 in stock') }));
    expect((await queue.list())[0]).toMatchObject({ state: 'done', documentId: 'doc-1', postError: 'Only 1 in stock' });
    // A refused post is not a refused save: it can never be corrected into a second document.
    await expect(queue.enqueue(intent('next'), { replaces: 'key' })).rejects.toThrow('saved already');
    await expect(queue.discard('key', mine)).rejects.toThrow();
  });

  it('does not retry a post for ever when the draft can no longer be read', async () => {
    const { queue } = setup();
    await queue.enqueue(intent('key', { post: true }));
    await queue.sync(mine, today, io({ post: refuses(404, 'Goods issue not found'), isPosted: refuses(404, 'Goods issue not found') }));
    expect((await queue.list())[0]).toMatchObject({ state: 'done', postError: 'Goods issue not found' });
  });

  it('notes on the phone that a send went out before the server answers', async () => {
    const { queue, storage } = setup();
    await queue.enqueue(intent());
    let stored: OfflineOperation[] = [];
    await queue.sync(mine, today, io({ create: async () => { stored = JSON.parse((await storage.getItem('q')) ?? '[]') as OfflineOperation[]; return answer; } }));
    expect(stored[0]).toMatchObject({ state: 'pending', unanswered: true });
    expect((await queue.list())[0].unanswered).toBeUndefined();
  });

  it('counts a post the server already has as posted', async () => {
    const { queue } = setup();
    await queue.enqueue(intent('key', { post: true }));
    await queue.sync(mine, today, io({ post: refuses(409, 'Document is already posted'), isPosted: async () => true }));
    expect((await queue.list())[0]).toMatchObject({ state: 'done', posted: true });
    expect((await queue.list())[0].postError).toBeUndefined();
  });

  it('keeps the reason and the fields of a refused document, and still sends the ones behind it', async () => {
    const { queue } = setup();
    await queue.enqueue(intent('bad'));
    await queue.enqueue(intent('good'));
    await queue.sync(mine, today, io({ create: async (row) => (row.id === 'bad' ? refuses(400, 'Insufficient stock', 'BAD_REQUEST', [{ path: 'items.0.quantity', message: 'Too many' }])() : answer) }));
    const rows = await queue.list();
    expect(rows[0]).toMatchObject({ state: 'conflict', error: 'Insufficient stock', payload: intent().payload, refusal: { fields: { 'items.0.quantity': 'Too many' } } });
    expect(rows[0].unanswered).toBeUndefined();
    expect(rows[1]).toMatchObject({ state: 'done' });
  });

  it('keeps waiting on a fault, a save still running, a lapsed sign-in or an old build', async () => {
    for (const create of [refuses(500, 'Something went wrong'), refuses(409, 'Still being saved', 'SAVE_IN_PROGRESS'), refuses(401, 'Sign in'), refuses(426, 'Update the app')]) {
      const { queue } = setup();
      await queue.enqueue(intent());
      await queue.sync(mine, today, io({ create }));
      expect((await queue.list())[0]).toMatchObject({ state: 'pending', unanswered: true });
    }
  });

  it('does not let one faulty document hold back the others, but stops when nothing gets through', async () => {
    const { queue } = setup();
    await queue.enqueue(intent('one'));
    await queue.enqueue(intent('two'));
    const sent: string[] = [];
    await queue.sync(mine, today, io({ create: async (row) => { sent.push(row.id); return refuses(500, 'Fault')(); } }));
    expect(sent).toEqual(['one', 'two']);
    sent.length = 0;
    await queue.sync(mine, today, io({ create: async (row) => { sent.push(row.id); return noAnswer(); } }));
    expect(sent).toEqual(['one']);
  });

  it('remembers that a refused document may still be on the server after an unanswered send', async () => {
    const { queue } = setup();
    await queue.enqueue(intent());
    await queue.sync(mine, today, io({ create: noAnswer }));
    await queue.sync(mine, today, io({ create: refuses(403, 'You are not allowed') }));
    expect((await queue.list())[0]).toMatchObject({ state: 'conflict', unanswered: true });
  });

  it.each(['upgrade', 'rollback', 'fields-changed'])('holds a document for review when its own rules change (%s)', async (name) => {
    const { queue } = setup();
    await queue.enqueue(intent());
    const changed = config({ modules: { 'goods-issues': { usable: true, config: { requiredFields: [name] } } } });
    let calls = 0;
    await queue.sync(mine, () => changed, io({ create: async () => { calls++; return answer; } }));
    expect(calls).toBe(0);
    expect((await queue.list())[0]).toMatchObject({ state: 'conflict', refusal: { code: 'RULES_CHANGED' } });
    await queue.sendAgain('key', mine, { config: moduleStamp(changed, '/goods-issues'), stamp: 'module', rulesOf: 'shop' });
    await queue.sync(mine, () => changed, io({ create: async () => { calls++; return answer; } }));
    expect(calls).toBe(1);
  });

  it('ignores changes that are not this section’s rules', () => {
    const row = intent();
    expect(sameRules(row, config({ version: 9, phoneOff: ['pos'], serverCan: ['new-thing'], regional: { currency: 'INR' } }))).toBe(true);
    expect(sameRules(row, config({ modules: { 'goods-issues': { usable: false, config: {} } } }))).toBe(false);
  });

  it('leaves what is not a rule out of the stamp of an earlier build', () => {
    const stamp = configFingerprint(config({ phoneOff: ['pos'], plan: { name: 'Growth' }, serverCan: ['new-thing'] }));
    expect(stamp).toBe(configFingerprint(config()));
    expect(configFingerprint(config({ version: 4 }))).not.toBe(stamp);
  });

  it('reads the stamp of an earlier build by this section’s rules only', () => {
    const old = intent('key', { stamp: undefined, config: configFingerprint(config({ phoneOff: ['pos'] })) });
    expect(sameRules(old, config({ version: 4 }))).toBe(true);
    expect(sameRules({ ...old, config: 'v1' }, config())).toBe(false);
  });

  describe('with several shops', () => {
    const serials = (usable: boolean) => config({ modules: { 'goods-issues': { usable: true, config: {} }, serials: { usable, config: {} } } });
    /** Serial numbers are on in the main shop, and off in the town shop. */
    const settings: Record<string, object> = { main: serials(true), town: serials(false) };
    const saved = (id: string, shopId: string, rulesOf: string | undefined) => intent(id, { shopId, rulesOf, config: moduleStamp(settings[rulesOf ?? 'main'], '/goods-issues') });
    const rulesFor = (row: OfflineOperation) => settings[rulesShop(row, 'main') ?? 'main'];

    it('compares each row with the settings it was saved under, and sends it', async () => {
      const { queue } = setup();
      await queue.enqueue(saved('town', 'town', 'town'));
      await queue.enqueue(saved('main', 'main', 'main'));
      // Made for the town shop while the person worked in the main one.
      await queue.enqueue(saved('across', 'town', 'main'));
      // An earlier build took the settings of the person's own shop, and did not say so.
      await queue.enqueue(saved('earlier', 'town', undefined));
      const sent: string[] = [];
      await queue.sync(mine, rulesFor, io({ create: async (row) => { sent.push(`${row.id} in ${row.shopId}`); return answer; } }));
      expect(sent).toEqual(['town in town', 'main in main', 'across in town', 'earlier in town']);
    });

    it('holds only the rows of the shop whose settings have changed', async () => {
      const { queue } = setup();
      await queue.enqueue(saved('town', 'town', 'town'));
      await queue.enqueue(saved('main', 'main', 'main'));
      await queue.sync(mine, (row) => (row.rulesOf === 'town' ? serials(true) : rulesFor(row)), io());
      expect((await queue.list()).map((row) => [row.id, row.state])).toEqual([['town', 'conflict'], ['main', 'done']]);
    });

    it('sends nothing more once the settings of a shop cannot be read, and keeps what was sent', async () => {
      const { queue } = setup();
      await queue.enqueue(saved('main', 'main', 'main'));
      await queue.enqueue(saved('town', 'town', 'town'));
      await queue.enqueue(saved('later', 'main', 'main'));
      await queue.sync(mine, (row) => (row.rulesOf === 'town' ? noAnswer() : rulesFor(row)), io());
      expect((await queue.list()).map((row) => row.state)).toEqual(['done', 'pending', 'pending']);
    });

    it('saves under the newest settings there are, and remembers of which shop they are', () => {
      const kept = [{ shopId: 'main', readAt: 1, config: 'of main' }, { shopId: 'town', readAt: 3, config: 'of town' }, { shopId: null, readAt: 2, config: 'of nobody' }];
      expect(rulesToSaveUnder(kept)).toMatchObject({ shopId: 'town', config: 'of town' });
      expect(rulesToSaveUnder([])).toBeNull();
      expect([rulesShop({ rulesOf: 'town' }, 'main'), rulesShop({ rulesOf: null }, 'main'), rulesShop({}, null)]).toEqual(['town', 'main', null]);
    });
  });

  it('sends nothing of another person or another company', async () => {
    const { queue } = setup();
    await queue.enqueue(intent('other-company', { companyId: 'c2' }));
    await queue.enqueue(intent('other-person', { owner: 'b:shop' }));
    await queue.enqueue(intent('earlier', { companyId: undefined }));
    await queue.sync(mine, today, io({ create: async () => { throw new Error('Must not send'); } }));
    const rows = await queue.list();
    expect(rows.map((row) => row.state)).toEqual(['pending', 'pending', 'pending']);
    expect(visibleRows(rows, 'a', 'c1').map((row) => row.id)).toEqual(['earlier']);
  });

  it('gives an earlier row to the company whose shop it names, and to no other', async () => {
    const { queue } = setup();
    await queue.enqueue(intent('here', { companyId: undefined }));
    await queue.enqueue(intent('there', { companyId: undefined, shopId: 'elsewhere' }));
    await queue.adopt('a', 'c1', new Set(['shop']));
    expect((await queue.list()).map((row) => row.companyId)).toEqual(['c1', undefined]);
  });

  it('swaps a refused document for its correction in one write', async () => {
    const { queue } = setup();
    await queue.enqueue(intent());
    await queue.sync(mine, today, io({ create: refuses(400, 'Bad quantity') }));
    await queue.enqueue(intent('fixed', { payload: { items: [{ quantity: 1 }] } }), { replaces: 'key' });
    expect((await queue.list()).map((row) => [row.id, row.state])).toEqual([['fixed', 'pending']]);
    await expect(queue.enqueue(intent('again'), { replaces: 'fixed' })).rejects.toThrow('being sent');
  });

  it('remembers every refused document that a correction stands for, also once it is sent', async () => {
    const { queue } = setup();
    await queue.enqueue(intent('first'));
    await queue.sync(mine, today, io({ create: refuses(400, 'Bad quantity') }));
    await queue.enqueue(intent('second'), { replaces: 'first' });
    await queue.sync(mine, today, io({ create: refuses(400, 'Bad price') }));
    await queue.enqueue(intent('third'), { replaces: 'second' });
    await queue.sync(mine, today, io());
    expect((await queue.list()).map((row) => [row.id, row.state, row.replaced])).toEqual([['third', 'done', ['second', 'first']]]);
  });

  it('tells of what was refused, and of what was saved and not posted, each once', async () => {
    const { queue } = setup();
    await queue.enqueue(intent('bad'));
    await queue.enqueue(intent('draft', { post: true }));
    await queue.enqueue(intent('good', { post: true }));
    const told: string[] = [];
    const sending = io({
      create: async (row) => (row.id === 'bad' ? refuses(400, 'No')() : { data: { id: row.id } }),
      post: async (row) => (row.id === 'draft' ? refuses(400, 'Only 1 in stock')() : undefined),
      onRefused: (row) => void told.push(row.id),
    });
    await queue.sync(mine, today, sending);
    await queue.sync(mine, today, sending);
    expect(told).toEqual(['bad', 'draft']);
  });

  it('deletes only what needs fixing, keeps it listed, and waits for nothing', async () => {
    const { queue } = setup();
    await queue.enqueue(intent());
    await expect(queue.discard('key', mine)).rejects.toThrow();
    await queue.sync(mine, today, io({ create: refuses(400, 'No') }));
    await queue.discard('key', mine);
    expect((await queue.list())[0]).toMatchObject({ state: 'done' });
    expect((await queue.list())[0].discardedAt).toBeGreaterThan(0);
  });

  it('marks a document the server turns out to hold, and still posts it if asked', async () => {
    const { queue } = setup();
    await queue.enqueue(intent('key', { post: true }));
    await queue.sync(mine, today, io({ create: refuses(409, 'Used', 'IDEMPOTENCY_KEY_REUSED') }));
    await queue.markSaved('key', mine, 'doc-7');
    await queue.sync(mine, today, io({ create: async () => { throw new Error('Must not create'); } }));
    expect((await queue.list())[0]).toMatchObject({ state: 'done', documentId: 'doc-7', posted: true });
  });

  it('serializes concurrent sync calls and sends a pending intent once', async () => {
    const { queue } = setup();
    await queue.enqueue(intent());
    let calls = 0;
    const counting = io({ create: async () => { calls++; return answer; } });
    await Promise.all([queue.sync(mine, today, counting), queue.sync(mine, today, counting)]);
    expect(calls).toBe(1);
  });

  it('tells whoever shows it once for each write, and only when it stands on the phone', async () => {
    const { queue, storage } = setup();
    let told = 0;
    const seen: number[] = [];
    const stop = queue.onChange(() => {
      told += 1;
      throw new Error('a page that failed');
    });
    queue.onChange(() => void queue.list().then((rows) => seen.push(rows.length)));
    await queue.enqueue(intent('one'));
    expect(told).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(seen).toEqual([1]);
    // Nothing of theirs is without a company: nothing is written.
    await queue.adopt('a', 'c1', new Set(['shop']));
    await queue.list();
    expect(told).toBe(1);
    await queue.remove('one');
    expect(told).toBe(2);

    const write = storage.setItem;
    storage.setItem = async () => Promise.reject(new Error('full'));
    await expect(queue.enqueue(intent('two'))).rejects.toThrow('full');
    expect(told).toBe(2);
    storage.setItem = write;
    stop();
    await queue.enqueue(intent('two'));
    expect(told).toBe(2);
  });

  it('knows that a document which never left the phone is not on the server', async () => {
    const { queue } = setup();
    await queue.enqueue(intent());
    await queue.sync(mine, today, io({ create: async () => { throw new NotSentError('Signed out'); } }));
    const [row] = await queue.list();
    expect([row.state, row.unanswered]).toEqual(['pending', undefined]);
  });

  describe('takes little room', () => {
    const line = (index: number) => ({ productId: `3f2504e0-4f89-41d3-9a0c-${String(index).padStart(12, '0')}`, quantity: 12, rate: 1250.5, storageLocationId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', lineDescription: 'Basmati rice, 5 kg bag' });
    const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c33';
    const receiptOf = (lines: number, id: string, over: Partial<OfflineOperation> = {}): OfflineOperation =>
      intent(id, { owner: `a:${ID}01`, companyId: `${ID}02`, shopId: `${ID}03`, path: '/goods-receipts', payload: { supplierName: 'Sri Lakshmi Traders', items: Array.from({ length: lines }, (_, index) => line(index)) }, form: { lines: Array.from({ length: lines }, (_, index) => line(index)) }, savedAt: 1_798_800_000_000, ...over });
    /** As the app of today keeps one that it has sent: with the request, and with the whole answer. */
    const sentBefore = (id: string, over: Partial<OfflineOperation> = {}): OfflineOperation => {
      const { form, ...row } = receiptOf(60, id);
      return { ...row, state: 'done', documentId: `${ID}04`, documentNumber: `GR-${id}`, posted: true, result: { success: true, data: { id: `${ID}04`, grNumber: `GR-${id}`, lines: form } }, ...over };
    };
    const held = async ({ storage }: ReturnType<typeof setup>) => (await storage.getItem('q')) ?? '';

    it('of a document that is finished, only what the list shows of it', async () => {
      const phone = setup();
      await phone.queue.enqueue(receiptOf(60, 'one', { post: true }));
      const before = (await held(phone)).length;
      await phone.queue.sync(rowsOf('a', `${ID}02`), today, io({ create: async () => ({ data: { id: 'doc-9', grNumber: 'GR-9', lines: [line(1)] } }) }));
      expect(before).toBeGreaterThan(20_000);
      expect((await held(phone)).length).toBeLessThan(1000);
      const [row] = await phone.queue.list();
      expect(row).toMatchObject({ id: 'one', state: 'done', documentId: 'doc-9', documentNumber: 'GR-9', posted: true, payload: {}, about: { name: 'Sri Lakshmi Traders', lines: 60 } });
      expect(['form', 'result', 'refusal'].filter((part) => part in row)).toEqual([]);
    });

    it('of fifty receipts of 60 lines that an earlier build has sent, less than 50 KB from the next write on, and nothing that waits is touched', async () => {
      const phone = setup();
      const waits = receiptOf(15, 'waits', { unanswered: true });
      const stuck = receiptOf(15, 'stuck', { state: 'conflict', error: 'No', refusal: { message: 'No', fields: {} } });
      const sent = Array.from({ length: 50 }, (_, index) => sentBefore(String(index)));
      await phone.storage.setItem('q', JSON.stringify([...sent, waits, stuck]));
      expect(textBytes(await held(phone))).toBeGreaterThan(1_000_000);
      // Any change writes the whole list.
      await phone.queue.sendAgain('stuck', rowsOf('a', `${ID}02`), { config: stuck.config, stamp: 'module', rulesOf: null });
      const rows = await phone.queue.list();
      expect(textBytes(JSON.stringify(rows.filter((row) => row.state === 'done')))).toBeLessThan(50_000);
      expect(rows.find((row) => row.id === 'waits')).toEqual(waits);
      expect(rows.find((row) => row.id === 'stuck')).toMatchObject({ payload: stuck.payload, form: stuck.form, state: 'pending' });
      expect(rows.slice(0, 2).map((row) => [row.documentNumber, row.documentId, aboutOf(row).lines])).toEqual([['GR-0', `${ID}04`, 60], ['GR-1', `${ID}04`, 60]]);
    });

    it('keeps the number that an earlier build had only in the answer', async () => {
      const { queue, storage } = setup();
      const old = sentBefore('7', { documentId: undefined, documentNumber: undefined });
      await storage.setItem('q', JSON.stringify([old]));
      expect(numberOf((await queue.list())[0])).toBe('GR-7');
      await queue.enqueue(intent('next'));
      expect((await queue.list()).find((row) => row.id === '7')).toMatchObject({ documentId: `${ID}04`, documentNumber: 'GR-7' });
    });

    it.each(['this version', 'an earlier build'])('knows the same document again when the app was closed before its draft was cleared (sent by %s)', async (by) => {
      const { queue, storage } = setup();
      const document = receiptOf(3, 'key');
      const theirs = rowsOf('a', `${ID}02`);
      if (by === 'this version') {
        await queue.enqueue(document);
        await queue.sync(theirs, today, io());
      } else await storage.setItem('q', JSON.stringify([{ ...document, state: 'done', documentId: 'doc-1', documentNumber: 'GI-1', result: answer }]));
      const write = vi.fn(async () => answer);
      // The same form once more, and it is sent no second time.
      expect(await queue.put(receiptOf(3, 'key', { savedAt: 5 }), theirs)).toBe(true);
      await queue.sync(theirs, today, io({ create: write }));
      expect(write).not.toHaveBeenCalled();
      expect((await queue.list()).map((row) => [row.id, row.documentNumber])).toEqual([['key', 'GI-1']]);
      // With another line it is another document, and only the person can say so.
      expect(await queue.put(receiptOf(4, 'key'), theirs)).toBe(false);
      expect(await queue.put({ ...receiptOf(3, 'key'), path: '/goods-issues' }, theirs)).toBe(false);
    });

    it('takes no new document over the limit, counted in bytes, and still takes a correction', async () => {
      const phone = setup();
      // A Tamil letter is three bytes: by letters this would be far below.
      const large = (id: string) => intent(id, { payload: { issueReason: 'அ'.repeat(200_000) } });
      await phone.queue.enqueue(large('one'));
      await phone.queue.enqueue(large('two'));
      const before = await held(phone);
      expect([before.length < MOST_BYTES / 3, textBytes(before) < MOST_BYTES]).toEqual([true, true]);
      await expect(phone.queue.enqueue(large('three'))).rejects.toThrow(TOO_MUCH_WORDS);
      expect(await held(phone)).toBe(before);
      await phone.queue.enqueue(intent('small'));
      await phone.queue.sync(mine, today, io({ create: refuses(400, 'No') }));
      await phone.storage.setItem('q', (await held(phone)).replace('"small"', `"small","filler":"${'x'.repeat(400_000)}"`));
      await phone.queue.enqueue(large('fixed'), { replaces: 'one' });
      expect((await phone.queue.list()).map((row) => row.id).sort()).toEqual(['fixed', 'small', 'two']);
    });

    it('does not count what was sent, so that a phone full of it can go on', async () => {
      const { queue, storage } = setup();
      await storage.setItem('q', JSON.stringify(Array.from({ length: 50 }, (_, index) => sentBefore(String(index), { result: { data: { id: 'd', filler: 'x'.repeat(40_000) } } }))));
      await queue.enqueue(intent('new'));
      expect((await queue.list()).at(-1)?.id).toBe('new');
    });
  });

  it('fails visibly on damaged storage instead of replacing pending data', async () => {
    const { queue, storage } = setup();
    await storage.setItem('q', 'broken-json');
    await expect(queue.enqueue(intent())).rejects.toThrow();
    expect(await storage.getItem('q')).toBe('broken-json');
  });
});
