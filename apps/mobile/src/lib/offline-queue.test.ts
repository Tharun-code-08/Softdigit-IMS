import { describe, expect, it } from 'vitest';
import { NotSentError } from '@/lib/errors';
import {
  configFingerprint,
  moduleStamp,
  OfflineQueue,
  rowsOf,
  rulesShop,
  rulesToSaveUnder,
  sameRules,
  unsentElsewhere,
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
    expect(unsentElsewhere(rows, 'a', 'c1')).toBe(1);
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

  it('fails visibly on damaged storage instead of replacing pending data', async () => {
    const { queue, storage } = setup();
    await storage.setItem('q', 'broken-json');
    await expect(queue.enqueue(intent())).rejects.toThrow();
    expect(await storage.getItem('q')).toBe('broken-json');
  });
});
