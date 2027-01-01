import { describe, expect, it } from 'vitest';
import { NotSentError } from './errors';
import { ewayRoute } from './eway-bill';
import {
  classifySaveError,
  foundRoute,
  idempotencyHeaders,
  readCheck,
  RESEND_FOR_MS,
  saveRecordKey,
  SaveOnce,
  savedRoute,
  startAfresh,
  usableKey,
  type SaveCheck,
  type Saved,
} from './save-once';

const answer = (status: number, code = 'BAD_REQUEST', message = 'No') => ({ isAxiosError: true, response: { status, data: { success: false, error: { code, message } } } });
const silence = () => ({ isAxiosError: true, code: 'ERR_NETWORK', message: 'Network Error' });

type Body = { amount: number };

function setup(opts: {
  sends: Array<unknown>;
  checks?: Array<SaveCheck | Error | Promise<SaveCheck>>;
  online?: () => boolean;
  disk?: Map<string, string>;
  now?: () => number;
  prefix?: string;
  keepRefused?: boolean;
}) {
  const disk = opts.disk ?? new Map<string, string>();
  const sent: Array<{ body: Body; key: string; kept: boolean }> = [];
  const saved: Saved<string>[] = [];
  let made = 0;
  const checks = [...(opts.checks ?? [])];
  const sends = [...opts.sends];
  const save = new SaveOnce<Body, string>({
    storage: {
      getItem: async (k) => disk.get(k) ?? null,
      setItem: async (k, v) => void disk.set(k, v),
      removeItem: async (k) => void disk.delete(k),
    },
    recordKey: 'rec',
    send: async (body, key) => {
      sent.push({ body, key, kept: disk.has('rec') });
      const next = sends.shift();
      if (typeof next === 'string') return next;
      if (next instanceof Promise) return next as Promise<string>;
      throw next;
    },
    check: async () => {
      const next = checks.shift() ?? { saved: false };
      if (next instanceof Error) throw next;
      return next;
    },
    makeKey: () => `${opts.prefix ?? 'key'}-${(made += 1)}`,
    isOnline: opts.online,
    now: opts.now,
    onSaved: (s) => void saved.push(s),
    keepRefused: opts.keepRefused,
  });
  return { save, disk, sent, saved };
}

/** An answer that arrives when the test says so. */
function later<T>() {
  let answer!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    answer = resolve;
  });
  return { promise, answer };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('what a failed send means', () => {
  it('knows the three ends', () => {
    expect(classifySaveError(answer(400), false).end).toBe('refused');
    expect(classifySaveError(answer(422), true).end).toBe('refused');
    expect(classifySaveError(silence(), false).end).toBe('unknown');
    expect(classifySaveError(answer(500), false).end).toBe('unknown');
    expect(classifySaveError(answer(408), false).end).toBe('unknown');
    expect(classifySaveError(new Error('odd'), false).end).toBe('unknown');
  });

  it('keeps the key while the server is still at work, or holds other contents', () => {
    expect(classifySaveError(answer(409, 'SAVE_IN_PROGRESS'), false)).toEqual({ end: 'unknown', inProgress: true });
    expect(classifySaveError(answer(409, 'IDEMPOTENCY_KEY_REUSED'), false).end).toBe('key-used');
    expect(classifySaveError(answer(409, 'CONFLICT'), false).end).toBe('refused');
  });

  it('does not take a shut door on a second send as a refusal', () => {
    for (const status of [401, 403, 426, 429]) {
      expect(classifySaveError(answer(status), false).end).toBe('refused');
      expect(classifySaveError(answer(status), true).end).toBe('unknown');
    }
    expect(classifySaveError(new NotSentError('offline'), false).end).toBe('refused');
    expect(classifySaveError(new NotSentError('offline'), true).end).toBe('unknown');
  });
});

describe('SaveOnce', () => {
  it('writes the key and body down before sending, and clears them once saved', async () => {
    const { save, disk, sent, saved } = setup({ sends: ['done'] });
    await save.load();
    const end = await save.submit({ amount: 5 });
    expect(end.end).toBe('saved');
    expect(sent).toEqual([{ body: { amount: 5 }, key: 'key-1', kept: true }]);
    expect(saved).toEqual([{ via: 'send', key: 'key-1', result: 'done' }]);
    expect(disk.size).toBe(0);
    // Nothing more is sent until the screen asks for a fresh form, which takes a new key.
    expect((await save.submit({ amount: 5 })).end).toBe('ignored');
    save.again();
    expect(save.getState().key).toBe('key-2');
  });

  it('sends once for two taps', async () => {
    const { save, sent } = setup({ sends: ['done'] });
    await save.load();
    await Promise.all([save.submit({ amount: 5 }), save.submit({ amount: 5 })]);
    expect(sent).toHaveLength(1);
  });

  it('unlocks the form after a refusal and keeps the key', async () => {
    const { save, disk } = setup({ sends: [answer(400, 'BAD_REQUEST', 'Too much'), 'done'] });
    await save.load();
    const end = await save.submit({ amount: 5 });
    expect(end.end).toBe('refused');
    expect(save.getState()).toMatchObject({ phase: 'ready', key: 'key-1', refusal: { message: 'Too much' } });
    expect(disk.size).toBe(0);
    await save.submit({ amount: 4 });
    expect(save.getState().phase).toBe('saved');
  });

  it('holds the form after no answer, asks, and sends the same again', async () => {
    const { save, sent, disk } = setup({ sends: [silence(), 'done'], checks: [{ saved: false }] });
    await save.load();
    expect((await save.submit({ amount: 5 })).end).toBe('unknown');
    expect(save.getState()).toMatchObject({ phase: 'unknown', unknown: { body: { amount: 5 }, why: 'no-answer', canResend: true } });
    expect(disk.size).toBe(1);
    expect((await save.submit({ amount: 9 })).end).toBe('ignored');
    expect((await save.resend()).end).toBe('saved');
    expect(sent.map((s) => [s.key, s.body.amount])).toEqual([['key-1', 5], ['key-1', 5]]);
    expect(disk.size).toBe(0);
  });

  it('finds the save by asking', async () => {
    const { save, saved, disk } = setup({ sends: [silence()], checks: [{ saved: true, kind: 'payment', id: 'p1' }] });
    await save.load();
    expect((await save.submit({ amount: 5 })).end).toBe('saved');
    expect(saved).toEqual([{ via: 'check', key: 'key-1', kind: 'payment', id: 'p1' }]);
    expect(disk.size).toBe(0);
  });

  it('comes back held after the app is closed, with the same key and body', async () => {
    const first = setup({ sends: [silence()], checks: [new Error('no signal')] });
    await first.save.load();
    await first.save.submit({ amount: 5 });
    const second = setup({ sends: ['done'], disk: first.disk, prefix: 'fresh' });
    await second.save.load();
    expect(second.save.getState()).toMatchObject({ phase: 'unknown', key: 'key-1', unknown: { body: { amount: 5 } } });
    await second.save.resend();
    expect(second.sent[0]).toMatchObject({ key: 'key-1', body: { amount: 5 } });
  });

  it('asks before saying a second send was refused', async () => {
    const found = setup({ sends: [silence(), answer(400)], checks: [{ saved: false }, { saved: true, kind: 'payment', id: 'p1' }] });
    await found.save.load();
    await found.save.submit({ amount: 5 });
    expect((await found.save.resend()).end).toBe('saved');

    const unreachable = setup({ sends: [silence(), answer(400)], checks: [{ saved: false }, new Error('down')] });
    await unreachable.save.load();
    await unreachable.save.submit({ amount: 5 });
    expect((await unreachable.save.resend()).end).toBe('unknown');
    expect(unreachable.disk.size).toBe(1);

    const nothing = setup({ sends: [silence(), answer(400)], checks: [{ saved: false }, { saved: false }] });
    await nothing.save.load();
    await nothing.save.submit({ amount: 5 });
    expect((await nothing.save.resend()).end).toBe('refused');
    expect(nothing.disk.size).toBe(0);
  });

  it('never takes a new key for a used one without being told to', async () => {
    const other: SaveCheck = { saved: true, kind: 'payment', id: 'p1' };
    const { save, disk, saved } = setup({ sends: [answer(409, 'IDEMPOTENCY_KEY_REUSED', 'Already used')], checks: [other, other] });
    await save.load();
    expect((await save.submit({ amount: 5 })).end).toBe('unknown');
    // The save under the key holds other contents: what was sent here is not saved.
    expect(save.getState()).toMatchObject({ phase: 'unknown', key: 'key-1', unknown: { why: 'key-used', canResend: false, found: { kind: 'payment', id: 'p1' } } });
    await save.check();
    expect(save.getState().phase).toBe('unknown');
    expect(saved).toEqual([]);
    expect((await save.resend()).end).toBe('ignored');
    await save.startNew();
    expect(save.getState()).toMatchObject({ phase: 'ready', key: 'key-2' });
    expect(disk.size).toBe(0);
  });

  it('still knows after a restart that the key holds something else', async () => {
    const other: SaveCheck = { saved: true, kind: 'invoice', id: 'i1' };
    const first = setup({ sends: [answer(409, 'IDEMPOTENCY_KEY_REUSED')], checks: [new Error('no signal')] });
    await first.save.load();
    await first.save.submit({ amount: 5 });
    const second = setup({ sends: [], disk: first.disk, checks: [other], prefix: 'fresh' });
    await second.save.load();
    expect(second.save.getState()).toMatchObject({ phase: 'unknown', unknown: { why: 'key-used', found: { id: 'i1' } } });
    expect(second.saved).toEqual([]);
    expect(second.disk.size).toBe(1);
  });

  it('says when a save it found was sent on an earlier visit', async () => {
    let now = 1_000;
    const first = setup({ sends: [silence()], checks: [new Error('no signal')], now: () => now });
    await first.save.load();
    await first.save.submit({ amount: 5 });
    now = 5_000;
    const second = setup({ sends: [], disk: first.disk, checks: [{ saved: true, kind: 'payment', id: 'p1' }], now: () => now, prefix: 'fresh' });
    await second.save.load();
    expect(second.saved).toEqual([{ via: 'check', key: 'key-1', kind: 'payment', id: 'p1', earlierSince: 1_000 }]);
  });

  it('lets a new one start while the old one is being asked about, and ignores the late answer', async () => {
    const slow = later<SaveCheck>();
    const { save, saved, disk } = setup({ sends: [silence()], checks: [slow.promise] });
    await save.load();
    const first = save.submit({ amount: 5 });
    await settle();
    expect(save.getState().phase).toBe('checking');
    await save.startNew();
    expect(save.getState()).toMatchObject({ phase: 'ready', key: 'key-2' });
    slow.answer({ saved: true, kind: 'till-sale', id: 's1' });
    expect((await first).end).toBe('ignored');
    expect(save.getState()).toMatchObject({ phase: 'ready', key: 'key-2' });
    expect(saved).toEqual([]);
    expect(disk.size).toBe(0);
  });

  it('lets a slow first send be left behind, and ignores what it answers', async () => {
    const slow = later<string>();
    const { save, saved, disk } = setup({ sends: [slow.promise] });
    await save.load();
    const first = save.submit({ amount: 5 });
    await settle();
    await save.startNew();
    expect(save.getState()).toMatchObject({ phase: 'ready', key: 'key-2' });
    slow.answer('done');
    expect((await first).end).toBe('ignored');
    expect(saved).toEqual([]);
    expect(disk.size).toBe(0);
  });

  it('gives up the key even when the refusal came in just before', async () => {
    const { save, sent } = setup({ sends: [answer(400, 'BAD_REQUEST', 'No stock'), 'done'] });
    await save.load();
    await save.submit({ amount: 5 });
    await save.startNew();
    expect(save.getState()).toMatchObject({ phase: 'ready', key: 'key-2', refusal: null });
    await save.submit({ amount: 6 });
    expect(sent.map((s) => s.key)).toEqual(['key-1', 'key-2']);
  });

  it('ignores a resend that answers after a new one was started', async () => {
    const slow = later<string>();
    const { save, saved } = setup({ sends: [silence(), slow.promise] });
    await save.load();
    await save.submit({ amount: 5 });
    const again = save.resend();
    await save.startNew();
    slow.answer('done');
    expect((await again).end).toBe('ignored');
    expect(save.getState().phase).toBe('ready');
    expect(saved).toEqual([]);
  });

  it('keeps a save the server refuses when told to, with the reason', async () => {
    const first = setup({ sends: [silence()], checks: [new Error('no signal')] });
    await first.save.load();
    await first.save.submit({ amount: 5 });
    const kept = setup({ sends: [answer(400, 'BAD_REQUEST', 'Open a shift first'), 'done'], disk: first.disk, keepRefused: true, prefix: 'fresh' });
    await kept.save.load();
    expect((await kept.save.resend()).end).toBe('refused');
    expect(kept.save.getState()).toMatchObject({ phase: 'unknown', key: 'key-1', unknown: { refused: 'Open a shift first', canResend: true, body: { amount: 5 } } });
    expect(kept.disk.size).toBe(1);
    await kept.save.check();
    expect(kept.save.getState().unknown?.refused).toBe('Open a shift first');
    expect((await kept.save.resend()).end).toBe('saved');
    expect(kept.disk.size).toBe(0);
  });

  it('sends nothing while offline, and stops sending again after thirty days', async () => {
    let online = false;
    let now = 1_000;
    const { save, sent } = setup({ sends: [silence()], online: () => online, now: () => now });
    await save.load();
    expect((await save.submit({ amount: 5 })).end).toBe('refused');
    expect(sent).toHaveLength(0);
    online = true;
    await save.submit({ amount: 5 });
    now += RESEND_FOR_MS + 1;
    await save.check();
    expect(save.getState().unknown?.canResend).toBe(false);
  });

  it('keeps an older draft’s key', async () => {
    const { save, sent } = setup({ sends: ['done'] });
    await save.load();
    save.adoptKey('has spaces');
    save.adoptKey('m-old-key');
    await save.submit({ amount: 5 });
    expect(sent[0].key).toBe('m-old-key');
  });
});

describe('"Start a new one" on a screen', () => {
  const ways = () => {
    const ran: string[] = [];
    return { ran, form: { empty: () => void ran.push('empty'), keep: () => void ran.push('keep') } };
  };
  const handle = (save: SaveOnce<Body, string>) => ({ unknown: save.getState().unknown, startNew: () => save.startNew() });

  it('empties the form of a save that got no answer, once the new key is taken', async () => {
    const { save } = setup({ sends: [silence()], checks: [new Error('no signal')] });
    await save.load();
    await save.submit({ amount: 5 });
    const { ran, form } = ways();
    await startAfresh(handle(save), form);
    expect(ran).toEqual(['empty']);
    expect(save.getState()).toMatchObject({ phase: 'ready', key: 'key-2' });
  });

  it('keeps a form that was never saved, when the key holds something else', async () => {
    const { save } = setup({ sends: [answer(409, 'IDEMPOTENCY_KEY_REUSED')], checks: [{ saved: true, kind: 'invoice', id: 'i1' }] });
    await save.load();
    await save.submit({ amount: 5 });
    const { ran, form } = ways();
    await startAfresh(handle(save), form);
    expect(ran).toEqual(['keep']);
    expect(save.getState()).toMatchObject({ phase: 'ready', key: 'key-2' });
  });
});

describe('keys and answers', () => {
  it('keeps one record for each company, person and form', () => {
    expect(saveRecordKey('c', 'u', 'payment:1')).toBe('save-once:c:u:payment:1');
    expect(saveRecordKey('c', undefined, 'payment:1')).toBeNull();
    expect(saveRecordKey('c', 'u', null)).toBeNull();
  });

  it('spells the header the way the server reads it', () => {
    expect(idempotencyHeaders('k')).toEqual({ 'X-Idempotency-Key': 'k' });
    expect(usableKey('3f2b8c1e-0a4d-4b7e-9c11-2d5e6f7a8b9c')).toBe(true);
    expect(usableKey('a b')).toBe(false);
  });

  it('reads the answer about a key, and only a clear one', () => {
    expect(readCheck({ saved: false })).toEqual({ saved: false });
    expect(readCheck({ saved: true, kind: 'invoice', id: 'i1' })).toEqual({ saved: true, kind: 'invoice', id: 'i1' });
    expect(() => readCheck({})).toThrow();
    expect(savedRoute('sales-quotation', 'q1')).toBe('/quotations/q1');
    expect(savedRoute('payment', 'p1')).toBe('/payments/p1');
    expect(savedRoute('customer-refund', 'r1')).toBeNull();
    expect(savedRoute('invoice', '../x')).toBeNull();
  });

  it('opens what was saved where the form would have gone, such as an e-way bill in its own shop', () => {
    const own = (id: string) => ewayRoute({ id, shopId: 's-town' });
    expect(foundRoute({ kind: 'eway-bill', id: 'e1' }, own)).toBe('/eway-bills/e1?shop=s-town');
    // A window goes nowhere after a save.
    expect(foundRoute({ kind: 'eway-bill', id: 'e1' })).toBe('/eway-bills/e1');
    // Under the key stands something of another kind.
    expect(foundRoute({ kind: 'invoice', id: 'i1' }, own)).toBe('/invoices/i1');
    expect(foundRoute({ kind: 'eway-bill', id: 'e1' }, () => '/eway-bills/e10')).toBe('/eway-bills/e1');
    // Nothing, no page of its own on the phone, and no id.
    expect([foundRoute(null, own), foundRoute({ kind: 'customer-refund', id: 'r1' }, own), foundRoute({ kind: 'eway-bill', id: '../x' }, own)]).toEqual([null, null, null]);
  });
});
