import { describe, expect, it, vi } from 'vitest';
import { NotSentError } from '@/lib/errors';
import { NOT_FOUND_YET, STILL_OFFLINE } from '@/lib/save-once';
import { bothChangedText, checkEdit, draftOver, isChangedMeanwhile, meanwhileText, saveEdit, SavedInPart, sendOver, unmodifiedSince, type EditChange, type EditDeps, type Opened } from './edit-rules';

type Order = { remarks: string; lines: { id: string; quantity: number }[] };
const opened: Opened<Order> = { version: 'v1', values: { remarks: '', lines: [{ id: 'a', quantity: 2 }] } };
const change: EditChange<Order> = { typed: { remarks: 'Call first' }, values: { ...opened.values, remarks: 'Call first' }, opened };
const saved: Opened<Order> = { version: 'v2', values: { remarks: 'Call first', lines: [{ id: 'b', quantity: 2 }] } };
const byOthers: Opened<Order> = { version: 'v3', values: { remarks: 'By Meena', lines: [{ id: 'c', quantity: 5 }] } };

const noAnswer = { isAxiosError: true, message: 'Network Error' };
const answer = (status: number, code?: string, message = 'Not possible here') => ({ response: { status, data: { error: { code, message } } } });
const RECORD_CHANGED = answer(409, 'RECORD_CHANGED', 'This order was changed in the meantime.');

function deps(more: Partial<EditDeps<Order>> = {}): EditDeps<Order> {
  return { send: vi.fn(async () => undefined), read: vi.fn(async () => opened), isOnline: () => true, offline: 'Kept on this phone.', ...more };
}
const fails = (error: unknown) => vi.fn(async () => { throw error; });

describe('a change of a record', () => {
  it('is sent once with what it was typed over', async () => {
    const given = deps();
    expect(await saveEdit(change, given)).toEqual({ end: 'saved' });
    expect(given.send).toHaveBeenCalledWith(change);
    expect(given.read).not.toHaveBeenCalled();
  });

  it('is not sent without a signal', async () => {
    const given = deps({ isOnline: () => false });
    expect(await saveEdit(change, given)).toMatchObject({ end: 'refused', refusal: { message: 'Kept on this phone.' } });
    expect(given.send).not.toHaveBeenCalled();
    expect(await saveEdit(change, given, true)).toEqual({ end: 'unknown', note: STILL_OFFLINE });
  });

  it('that is refused says why, and nothing is read for it', async () => {
    const given = deps({ send: fails(answer(400, undefined, 'Only DRAFT sales orders can be updated')) });
    expect(await saveEdit(change, given)).toMatchObject({ end: 'refused', refusal: { message: 'Only DRAFT sales orders can be updated' } });
    expect(given.read).not.toHaveBeenCalled();
  });

  it('that is saved only in part says so, with the record as it is now', async () => {
    expect(await saveEdit(change, deps({ send: fails(new SavedInPart('Saved. The stock levels were not: too high')), read: async () => saved }))).toEqual({ end: 'part', message: 'Saved. The stock levels were not: too high', now: saved });
  });
});

describe('after a lost answer', () => {
  it('it is saved when the record stands as asked', async () => {
    expect(await saveEdit(change, deps({ send: fails(noAnswer), read: async () => saved }))).toEqual({ end: 'saved' });
  });

  it('it is not known when the record is as before, or cannot be read', async () => {
    expect(await saveEdit(change, deps({ send: fails(noAnswer) }))).toEqual({ end: 'unknown', note: NOT_FOUND_YET });
    expect(await saveEdit(change, deps({ send: fails(noAnswer), read: fails(noAnswer) }))).toEqual({ end: 'unknown', note: null });
  });

  it('somebody else was faster when it is another record by now', async () => {
    expect(await saveEdit(change, deps({ send: fails(noAnswer), read: async () => byOthers }))).toEqual({ end: 'changed', now: byOthers });
  });

  it('a refusal of the second try can come from the first one, which was saved', async () => {
    const confirmed = answer(400, undefined, 'Only DRAFT sales orders can be updated');
    expect(await saveEdit(change, deps({ send: fails(confirmed), read: async () => saved }), true)).toEqual({ end: 'saved' });
    expect(await saveEdit(change, deps({ send: fails(confirmed) }), true)).toMatchObject({ end: 'refused' });
  });

  it('a refusal to let the person in says nothing about the first try', async () => {
    expect(await saveEdit(change, deps({ send: fails(answer(403)) }), true)).toEqual({ end: 'unknown', note: NOT_FOUND_YET });
    expect(await saveEdit(change, deps({ send: fails(answer(403)) }))).toMatchObject({ end: 'refused' });
  });

  it('"Check" only looks', async () => {
    const given = deps({ read: async () => saved });
    expect(await checkEdit(change, given)).toEqual({ end: 'saved' });
    expect(given.send).not.toHaveBeenCalled();
    expect(await checkEdit(change, deps())).toEqual({ end: 'unknown', note: NOT_FOUND_YET });
    expect(await checkEdit(change, deps({ read: async () => byOthers }))).toEqual({ end: 'changed', now: byOthers });
    expect(await checkEdit(change, deps({ isOnline: () => false }))).toEqual({ end: 'unknown', note: STILL_OFFLINE });
    expect(await checkEdit(change, deps({ read: fails(new NotSentError('No signal here.')) }))).toEqual({ end: 'unknown', note: 'Couldn’t check. No signal here.' });
  });
});

describe('a record that somebody has changed', () => {
  it('is known by its code, and by the words of an older server', () => {
    expect([RECORD_CHANGED, answer(409, undefined, 'Purchase order has been modified by another user. Refresh and try again.'), answer(409, 'DUPLICATE_RECORD'), answer(400)].map(isChangedMeanwhile)).toEqual([true, true, false, false]);
  });

  it('is handed on as it is now', async () => {
    expect(await saveEdit(change, deps({ send: fails(RECORD_CHANGED), read: async () => byOthers }))).toEqual({ end: 'changed', now: byOthers });
    expect(await saveEdit(change, deps({ send: fails(RECORD_CHANGED), read: fails(noAnswer) }))).toEqual({ end: 'changed', now: null });
  });

  it('was the person themselves when it stands as asked', async () => {
    expect(await saveEdit(change, deps({ send: fails(RECORD_CHANGED), read: async () => saved }))).toEqual({ end: 'saved' });
  });

  it('with lines is compared by what is in them, as they get new ids at each save', async () => {
    const more: EditChange<Order> = { ...change, typed: { lines: [{ id: 'a', quantity: 3 }] } };
    const now: Opened<Order> = { version: 'v2', values: { remarks: '', lines: [{ id: 'z', quantity: 3 }] } };
    const same = { lines: (one: Order['lines'], other: Order['lines']) => JSON.stringify(one.map(({ quantity }) => quantity)) === JSON.stringify(other.map(({ quantity }) => quantity)) };
    expect(await saveEdit(more, deps({ send: fails(RECORD_CHANGED), read: async () => now, same }))).toEqual({ end: 'saved' });
  });
});

describe('a change over a version that is not the newest', () => {
  const refusedOnce = () => vi.fn<(headers: Record<string, string>) => Promise<unknown>>().mockRejectedValueOnce(RECORD_CHANGED).mockResolvedValueOnce(undefined);

  it('is sent once more when nothing in the form is another thing', async () => {
    const patch = refusedOnce();
    await sendOver(change, { patch, read: async () => ({ version: 'v2', values: opened.values }) });
    expect(patch.mock.calls.map(([headers]) => headers)).toEqual([unmodifiedSince('v1'), unmodifiedSince('v2')]);
  });

  it('has read the newest record before it is sent again, so that what goes out can be made of that', async () => {
    let shipping = 150;
    const sent: number[] = [];
    const patch = async () => {
      sent.push(shipping);
      if (sent.length === 1) throw RECORD_CHANGED;
    };
    await sendOver(change, { patch, read: async () => { shipping = 200; return { version: 'v2', values: opened.values }; } });
    expect(sent).toEqual([150, 200]);
  });

  it('is left alone when somebody has changed something, and when it cannot be read', async () => {
    for (const read of [async () => byOthers, fails(noAnswer), async () => opened]) {
      const patch = refusedOnce();
      await expect(sendOver(change, { patch, read })).rejects.toBe(RECORD_CHANGED);
      expect(patch).toHaveBeenCalledTimes(1);
    }
  });

  it('is not sent again after any other refusal', async () => {
    const patch = fails(answer(400));
    const read = vi.fn(async () => opened);
    await expect(sendOver(change, { patch, read })).rejects.toEqual(answer(400));
    expect([patch.mock.calls.length, read.mock.calls.length]).toEqual([1, 0]);
  });
});

describe('where the server does not compare versions', () => {
  it('asks only when the same field was changed, and sends over the newest record', async () => {
    const askFirst = vi.fn(async () => true);
    const given = deps({ askFirst, read: async () => byOthers });
    expect(await saveEdit(change, given)).toEqual({ end: 'saved' });
    expect(askFirst).toHaveBeenCalledWith(['remarks'], byOthers.values);
    expect(given.send).toHaveBeenCalledWith({ typed: change.typed, values: { ...byOthers.values, remarks: 'Call first' }, opened: byOthers });
  });

  it('sends nothing when the person does not want to, or the record cannot be read', async () => {
    const given = deps({ askFirst: async () => false, read: async () => byOthers });
    expect(await saveEdit(change, given)).toEqual({ end: 'stopped' });
    const without = deps({ askFirst: async () => true, read: fails(noAnswer) });
    expect(await saveEdit(change, without)).toMatchObject({ end: 'refused' });
    for (const { send } of [given, without]) expect(send).not.toHaveBeenCalled();
  });

  it('does not ask about what nobody else has touched', async () => {
    const askFirst = vi.fn(async () => false);
    expect(await saveEdit(change, deps({ askFirst, read: async () => ({ version: 'v9', values: { ...opened.values, lines: [] } }) }))).toEqual({ end: 'saved' });
    expect(askFirst).not.toHaveBeenCalled();
  });
});

describe('a field that holds several values', () => {
  type Card = { name: string; own: Record<string, string> };
  const joins = { own: (typed: Card['own'], began: Card['own'], now: Card['own']) => ({ ...now, ...Object.fromEntries(Object.entries(typed).filter(([key, value]) => value !== began[key])) }) };
  const was: Opened<Card> = { version: 'v1', values: { name: 'Asha', own: { route: 'East', tier: 'Gold' } } };
  const own = { route: 'West', tier: 'Gold' };
  const mine: EditChange<Card> = { typed: { own }, values: { ...was.values, own }, opened: was };
  const theirs: Opened<Card> = { version: 'v2', values: { name: 'Asha', own: { route: 'East', tier: 'Silver' } } };
  const given = (more: Partial<EditDeps<Card>>): EditDeps<Card> => ({ send: vi.fn(async () => undefined), read: async () => theirs, isOnline: () => true, offline: '', joins, ...more });

  it('goes out over the newest record without undoing what somebody else has changed in it', async () => {
    const askFirst = vi.fn(async () => true);
    const send = vi.fn(async () => undefined);
    expect(await saveEdit(mine, given({ askFirst, send }))).toEqual({ end: 'saved' });
    expect(askFirst).not.toHaveBeenCalled();
    const both = { route: 'West', tier: 'Silver' };
    expect(send).toHaveBeenCalledWith({ typed: { own: both }, values: { name: 'Asha', own: both }, opened: theirs });
  });

  it('is saved after a lost answer, also when somebody else has changed another value since', async () => {
    const now: Opened<Card> = { version: 'v3', values: { name: 'Asha', own: { route: 'West', tier: 'Silver' } } };
    expect(await checkEdit(mine, given({ read: async () => now }))).toEqual({ end: 'saved' });
  });

  it('comes back from a draft over the record of now', () => {
    expect(draftOver({ version: 'v1', began: was.values, typed: { own } }, theirs, undefined, joins)).toEqual({ typed: { own: { route: 'West', tier: 'Silver' } }, since: was });
  });
});

describe('the draft of a change', () => {
  const kept = { version: 'v1', began: opened.values, typed: { remarks: 'Call first' } };

  it('lies over the record', () => {
    expect(draftOver(kept, opened)).toEqual({ typed: { remarks: 'Call first' }, since: null });
  });

  it('says over which record it was typed when that is another one by now', () => {
    expect(draftOver(kept, byOthers)).toEqual({ typed: { remarks: 'Call first' }, since: opened });
  });

  it('is over when it stands in the record: the save went through after all', () => {
    expect(draftOver(kept, saved)).toBeNull();
  });

  it('of an older version of the app keeps what is known, and one that cannot be read is none', () => {
    expect(draftOver({ ...kept, typed: { remarks: 'x', gone: 1 } }, opened)?.typed).toEqual({ remarks: 'x' });
    for (const broken of [null, 'x', {}, { version: 'v1', typed: { remarks: 'x' } }, { ...kept, typed: null }]) expect(draftOver(broken, opened)).toBeNull();
  });
});

it('the question names what both have changed', () => {
  expect(meanwhileText('order', true)).toBe('This order was changed since. Keep your changes, or start from the order as it is now?');
  expect(meanwhileText('order', false)).toBe('Somebody changed this order while you were typing. Keep your changes, or start from the order as it is now?');
  expect([bothChangedText(['lines', 'remarks'], { lines: 'Lines', remarks: 'Remarks' }), bothChangedText(['shopId'], { lines: 'Lines' })]).toEqual([' You both changed: Lines, Remarks.', '']);
});
