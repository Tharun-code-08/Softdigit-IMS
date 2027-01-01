import { describe, expect, it, vi } from 'vitest';
import { asSent, isSameText, sendOver } from './as-sent';

type Order = { remarks: string; lines: { id: string; quantity: string }[] };
const sameLines = (one: Order['lines'], other: Order['lines']) => one.length === other.length && one.every(({ quantity }, index) => Number(quantity) === Number(other[index].quantity));
const alike = { remarks: isSameText, lines: sameLines };
const order = (quantity: string, more: Partial<Order> = {}): Order => ({ remarks: '', lines: [{ id: 'a', quantity }], ...more });

describe('a record that is read after it was sent', () => {
  it('is in the writing of the person where it says the same', () => {
    const sent = order('2.50', { remarks: 'Call first ' });
    const now = { remarks: 'Call first', lines: [{ id: 'new', quantity: '2.5' }] };
    expect(asSent(now, sent, alike)).toEqual(sent);
  });

  it('stays as it is where it says something else, and while nothing was sent', () => {
    const now = order('3', { remarks: 'By Meena' });
    expect(asSent(now, order('2'), alike)).toEqual(now);
    expect(asSent(now, null, alike)).toBe(now);
  });
});

describe('sending a change over a version', () => {
  const changed = { response: { status: 409, data: { error: { code: 'RECORD_CHANGED', message: 'Changed' } } } };
  const opened = { version: 'v1', values: order('2') };
  const refusing = (version: string) => vi.fn(async (given: string) => { if (given === version) throw changed; });

  it('sends it once when the version fits', async () => {
    const send = vi.fn(async () => undefined);
    await sendOver(opened, send, async () => opened);
    expect(send.mock.calls).toEqual([['v1']]);
  });

  it('sends it again over a newer version with nothing else in it', async () => {
    const send = refusing('v1');
    await sendOver(opened, send, async () => ({ version: 'v2', values: order('2') }));
    expect(send.mock.calls).toEqual([['v1'], ['v2']]);
  });

  it('has read the newest record before it sends again, so that what is sent can be made of that', async () => {
    let shipping = 150;
    const sent: [string, number][] = [];
    await sendOver(opened, async (version) => { sent.push([version, shipping]); if (version === 'v1') throw changed; }, async () => {
      shipping = 200;
      return { version: 'v2', values: order('2') };
    });
    expect(sent).toEqual([['v1', 150], ['v2', 200]]);
  });

  it('does not when somebody has changed it, when it cannot be read, or when the version is the same', async () => {
    for (const read of [async () => ({ version: 'v2', values: order('5') }), async () => { throw new Error('No signal'); }, async () => opened]) {
      const send = refusing('v1');
      await expect(sendOver(opened, send, read)).rejects.toBe(changed);
      expect(send).toHaveBeenCalledTimes(1);
    }
  });

  it('passes any other refusal on', async () => {
    const refusal = { response: { status: 400, data: { error: { message: 'Rate must be > 0' } } } };
    const read = vi.fn(async () => opened);
    await expect(sendOver(opened, async () => { throw refusal; }, read)).rejects.toBe(refusal);
    expect(read).not.toHaveBeenCalled();
  });
});
