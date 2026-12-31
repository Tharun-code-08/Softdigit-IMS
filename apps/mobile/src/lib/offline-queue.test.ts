import { describe, expect, it } from 'vitest';
import { configFingerprint, OfflineQueue, type OfflineOperation } from './offline-queue';
const intent = (id = 'key'): OfflineOperation => ({ id, owner: 'a', shopId: 'shop', config: 'v1', path: '/goods-issues', payload: { items: [{ quantity: 2 }] }, state: 'pending' });
function setup() {
  const data = new Map<string, string>();
  const storage = { getItem: async (key: string) => data.get(key) ?? null, setItem: async (key: string, value: string) => { data.set(key, value); } };
  return { queue: new OfflineQueue(storage, 'q'), storage };
}
describe('durable warehouse intent queue', () => {
  it('bounds completed history while preserving unresolved operations', async () => {
    const { queue, storage } = setup();
    await storage.setItem('q', JSON.stringify([intent('pending'), ...Array.from({ length: 500 }, (_, i) => ({ ...intent(String(i)), state: 'done' }))]));
    await queue.enqueue(intent('new'));
    expect((await queue.list()).filter((row) => row.state === 'done')).toHaveLength(50);
    expect((await queue.list()).filter((row) => row.state === 'pending').map((row) => row.id)).toEqual(['pending', 'new']);
  });
  it('retains an uncertain request after restart and retries with the same key', async () => {
    const { queue, storage } = setup();
    await queue.enqueue(intent());
    await queue.sync('a', 'v1', async () => { throw new Error('Network timeout'); });
    const restarted = new OfflineQueue(storage, 'q');
    const sent: string[] = [];
    await restarted.sync('a', 'v1', async (row) => { sent.push(row.id); return { id: 'server-document' }; });
    expect(sent).toEqual(['key']);
    expect((await restarted.list())[0]).toMatchObject({ state: 'done', result: { id: 'server-document' } });
  });
  it.each(['upgrade-v2', 'rollback-v0', 'same-version-permissions-changed'])('persists %s conflicts until reviewed', async (version) => {
    const { queue } = setup(); await queue.enqueue(intent());
    let calls = 0;
    await queue.sync('a', version, async () => { calls++; });
    expect(calls).toBe(0); expect((await queue.list())[0].state).toBe('conflict');
    await queue.retry('key', 'a', version);
    await queue.sync('a', version, async () => { calls++; });
    expect(calls).toBe(1); expect((await queue.list())[0].state).toBe('done');
  });
  it('keeps a document waiting when this build is too old to send it', async () => {
    const { queue } = setup();
    await queue.enqueue(intent());
    await queue.sync('a', 'v1', async () => { throw Object.assign(new Error('Update the app'), { response: { status: 426 } }); });
    expect((await queue.list())[0].state).toBe('pending');
  });
  it('does not count switching a phone section on or off as a change of rules', () => {
    const config = { version: 3, modules: { 'goods-issues': { usable: true } } };
    expect(configFingerprint({ ...config, phoneOff: ['pos'] })).toBe(configFingerprint(config));
    expect(configFingerprint({ ...config, phoneOff: [] })).toBe(JSON.stringify(config));
    expect(configFingerprint({ ...config, version: 4 })).not.toBe(configFingerprint(config));
  });
  it('never replays another signed-in account\'s operations', async () => {
    const { queue } = setup(); await queue.enqueue(intent());
    await queue.sync('b', 'v1', async () => { throw new Error('Must not send'); });
    expect((await queue.list())[0].state).toBe('pending');
    await expect(queue.retry('key', 'b', 'v1')).rejects.toThrow();
  });
  it('serializes concurrent sync calls and sends a pending intent once', async () => {
    const { queue } = setup(); await queue.enqueue(intent()); let calls = 0;
    await Promise.all([queue.sync('a', 'v1', async () => { calls++; }), queue.sync('a', 'v1', async () => { calls++; })]);
    expect(calls).toBe(1);
  });
  it('persists validation conflicts without discarding their payload', async () => {
    const { queue } = setup(); await queue.enqueue(intent());
    await queue.sync('a', 'v1', async () => { throw Object.assign(new Error('Insufficient stock'), { response: { status: 409 } }); });
    expect((await queue.list())[0]).toMatchObject({ state: 'conflict', error: 'Insufficient stock', payload: intent().payload });
  });
  it('fails visibly on damaged storage instead of replacing pending data', async () => {
    const { queue, storage } = setup(); await storage.setItem('q', 'broken-json');
    await expect(queue.enqueue(intent())).rejects.toThrow();
    expect(await storage.getItem('q')).toBe('broken-json');
  });
});
