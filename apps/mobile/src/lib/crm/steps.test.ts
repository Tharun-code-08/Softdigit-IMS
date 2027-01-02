import { describe, expect, it, vi } from 'vitest';
import { removedAtSignOut } from '@/lib/auth/sign-out-rules';
import { NotSentError } from '@/lib/errors';
import { ownerOf, StepQueue, stepTitle, unsentWords, type Step } from './steps';

const step = (id: string, more: Partial<Step> = {}): Step => ({ id, owner: ownerOf('u1', 'c1'), companyId: 'c1', kind: 'note', about: 'Ravi', method: 'post', path: '/crm/leads/l1/notes', body: { note: id }, savedAt: 1, state: 'pending', ...more });
const mine = (row: Step) => row.owner === ownerOf('u1', 'c1');
const refusal = (status: number, message: string) => ({ isAxiosError: true, response: { status, data: { error: { message } } } });
const noSignal = { isAxiosError: true, message: 'Network Error' };

function setup() {
  const data = new Map<string, string>();
  const storage = { getItem: async (key: string) => data.get(key) ?? null, setItem: async (key: string, value: string) => void data.set(key, value) };
  const changed = vi.fn();
  const refused = vi.fn();
  const queue = new StepQueue(storage, 'q', changed, (row) => refused(row.id));
  const ids = async () => (await queue.list()).map((row) => row.id);
  return { queue, storage, changed, refused, ids };
}

describe('steps in the CRM that wait for a connection', () => {
  it('are sent once when it is back, oldest first, and leave the phone', async () => {
    const { queue, ids } = setup();
    for (const id of ['a', 'b']) expect(await queue.take(step(id), mine, null)).toEqual({ sent: false });
    const send = vi.fn(async (row: Step) => ({ id: row.id }));
    expect(await queue.sync(mine, send)).toBe(2);
    expect(send.mock.calls.map(([row]) => row.id)).toEqual(['a', 'b']);
    expect(await ids()).toEqual([]);
    expect(await queue.sync(mine, send)).toBe(0);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('keep their key when the answer is lost, also after the app was closed', async () => {
    const { queue, storage, ids } = setup();
    expect(await queue.take(step('a'), mine, async () => { throw noSignal; })).toEqual({ sent: false });
    expect(await ids()).toEqual(['a']);
    const later = new StepQueue(storage, 'q');
    expect((await later.list())[0]).toMatchObject({ id: 'a', unanswered: true, state: 'pending' });
    const send = vi.fn(async () => ({}));
    await later.sync(mine, send);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ id: 'a', body: { note: 'a' } }));
  });

  it('stop at the first without a connection, and go past one that the server cannot do just now', async () => {
    const { queue, ids } = setup();
    for (const id of ['a', 'b', 'c']) await queue.add(step(id));
    const away = vi.fn(async () => { throw noSignal; });
    await queue.sync(mine, away);
    expect(away).toHaveBeenCalledTimes(1);
    await queue.sync(mine, async (row) => { if (row.id === 'a') throw refusal(503, 'Busy'); });
    expect(await ids()).toEqual(['a']);
  });

  it('know that they never left the phone, unless an earlier send went without an answer', async () => {
    const { queue } = setup();
    await queue.add(step('a'));
    const stopped = async () => { throw new NotSentError('Another company is open now.'); };
    await queue.sync(mine, stopped);
    expect(await queue.list()).toEqual([step('a')]);
    await queue.sync(mine, async () => { throw noSignal; });
    await queue.sync(mine, stopped);
    expect(await queue.list()).toEqual([step('a', { unanswered: true })]);
  });

  it('give the answer to the form that waits for it', async () => {
    const { queue } = setup();
    expect(await queue.take(step('a'), mine, async () => ({ name: 'Ravi' }))).toEqual({ sent: true, answer: { name: 'Ravi' } });
  });

  it('are not kept when they are refused at the form, which still has what was typed', async () => {
    const { queue, ids } = setup();
    const error = refusal(400, 'This lead is closed. Open it again first');
    await expect(queue.take(step('a'), mine, async () => { throw error; })).rejects.toBe(error);
    expect(await ids()).toEqual([]);
  });

  it('stay with the reason when they are refused later, without holding up the others', async () => {
    const { queue, ids } = setup();
    for (const id of ['a', 'b']) await queue.add(step(id));
    await queue.sync(mine, async (row) => { if (row.id === 'a') throw refusal(404, 'Lead not found'); });
    expect(await queue.list()).toEqual([expect.objectContaining({ id: 'a', state: 'conflict', error: 'Lead not found' })]);
    const send = vi.fn(async () => ({}));
    await queue.sync(mine, send);
    expect(send).not.toHaveBeenCalled();
    await queue.sendAgain('a');
    await queue.sync(mine, send);
    expect([send.mock.calls.length, await ids()]).toEqual([1, []]);
  });

  it('are told of when they are refused and nobody waits for them, and not when a form does', async () => {
    const { queue, refused } = setup();
    await queue.add(step('waited'));
    const no = async () => { throw refusal(400, 'This lead is closed'); };
    await expect(queue.take(step('at-the-form'), mine, no)).rejects.toMatchObject({ response: { status: 400 } });
    expect(refused.mock.calls).toEqual([['waited']]);
    await queue.sync(mine, no);
    expect(refused).toHaveBeenCalledTimes(1);
  });

  it('can be added while another one is on its way, and go in the same round', async () => {
    const { queue, ids } = setup();
    let answer!: () => void;
    const first = new Promise<void>((resolve) => { answer = resolve; });
    const send = vi.fn(async (row: Step) => { if (row.id === 'a') await first; return row.id; });
    await queue.add(step('a'));
    const round = queue.sync(mine, send);
    const second = queue.take(step('b'), mine, send);
    await vi.waitFor(async () => expect(await ids()).toEqual(['a', 'b']));
    answer();
    expect(await round).toBeGreaterThan(0);
    expect(await second).toEqual({ sent: true, answer: 'b' });
    expect(send.mock.calls.map(([row]) => row.id)).toEqual(['a', 'b']);
  });

  it('are sent only in the company and by the person they belong to', async () => {
    const { queue, ids } = setup();
    await queue.add(step('theirs', { owner: ownerOf('u2', 'c1') }));
    await queue.add(step('elsewhere', { owner: ownerOf('u1', 'c2'), companyId: 'c2' }));
    const send = vi.fn(async () => ({}));
    await queue.sync(mine, send);
    expect(send).not.toHaveBeenCalled();
    expect(await ids()).toEqual(['theirs', 'elsewhere']);
  });

  it('are taken away at sign-out like other unsent work', async () => {
    const { queue, ids } = setup();
    await queue.add(step('a'));
    await queue.add(step('theirs', { owner: ownerOf('u2', 'c1') }));
    await queue.removeWhere((row) => removedAtSignOut(row, 'u1', 'keep'));
    expect(await ids()).toEqual(['a', 'theirs']);
    await queue.removeWhere((row) => removedAtSignOut(row, 'u1', 'delete'));
    expect(await ids()).toEqual(['theirs']);
  });

  it('say what waits in plain words', () => {
    expect([stepTitle(step('a')), stepTitle(step('a', { kind: 'lead', about: 'Meena' }))]).toEqual(['Note: Ravi', 'New lead: Meena']);
    expect([unsentWords(1), unsentWords(3)]).toEqual(['1 thing is not sent yet', '3 things are not sent yet']);
  });
});
