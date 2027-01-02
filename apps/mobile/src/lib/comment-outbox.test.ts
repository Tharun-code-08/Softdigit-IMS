import { describe, expect, it, vi } from 'vitest';
import type { PickedFile } from '@/lib/files/pick-file';
import { CommentOutbox, type UploadEnd } from './comment-outbox';

const picked = (name: string): PickedFile => ({ uri: `file:///${name}`, name, type: 'image/jpeg', size: 3, label: 'Photo, 1 KB', isCopy: true });
const READY: UploadEnd = { end: 'ready' };

/** An outbox with these files, whose uploads end when the test says so. */
function outboxWith(...keys: string[]) {
  const dropped: string[] = [];
  const outbox = new CommentOutbox((file) => dropped.push(file.name));
  for (const key of keys) outbox.hold(key, picked(key));
  const open: { key: string; end: (end: UploadEnd) => void }[] = [];
  const upload = vi.fn((key: string) => new Promise<UploadEnd>((end) => {
    open.push({ key, end });
  }));
  /** Ends the upload that is under way, and lets the next one begin. */
  const ends = async (end: UploadEnd) => {
    open.shift()?.end(end);
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { outbox, dropped, open, upload, ends };
}
const stateOf = (outbox: CommentOutbox, key: string) => outbox.getState().uploads.get(key)?.state;

describe('the files of comments', () => {
  it('go one at a time, and leave the phone once they have arrived', async () => {
    const { outbox, dropped, open, upload, ends } = outboxWith('a', 'b');
    const missing = outbox.send('receipt:1', ['a', 'b'], upload);
    expect(open.map(({ key }) => key)).toEqual(['a']);
    expect([stateOf(outbox, 'a'), stateOf(outbox, 'b'), outbox.getState().progress.get('receipt:1')]).toEqual(['sending', 'waiting', { position: 1, total: 2 }]);
    await ends(READY);
    expect([dropped, open.map(({ key }) => key), outbox.getState().progress.get('receipt:1')]).toEqual([['a'], ['b'], { position: 2, total: 2 }]);
    await ends(READY);
    expect(await missing).toBe(0);
    const { held, uploads, progress } = outbox.getState();
    expect([held.size, uploads.size, progress.size]).toEqual([0, 0, 0]);
  });

  it('that did not arrive stay, and go again', async () => {
    const { outbox, dropped, upload, ends } = outboxWith('a', 'b');
    const missing = outbox.send('receipt:1', ['a', 'b'], upload);
    await ends({ end: 'failed', problem: 'No signal.' });
    await ends(READY);
    expect(await missing).toBe(1);
    expect(outbox.getState().uploads.get('a')).toEqual({ state: 'failed', problem: 'No signal.' });
    expect([outbox.isHeld('a'), dropped]).toEqual([true, ['b']]);
    const again = outbox.send('receipt:1', ['a'], upload);
    expect(outbox.getState().progress.get('receipt:1')).toEqual({ position: 1, total: 1 });
    await ends(READY);
    expect([await again, outbox.isHeld('a')]).toEqual([0, false]);
  });

  it('are not sent twice by a second tap, nor when the phone does not have them', async () => {
    const { outbox, upload, ends } = outboxWith('a');
    const first = outbox.send('receipt:1', ['a', 'a'], upload);
    expect([await outbox.send('receipt:1', ['a'], upload), await outbox.send('receipt:1', ['gone'], upload)]).toEqual([0, 0]);
    await ends(READY);
    await first;
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it('of two records wait for each other, and each counts its own', async () => {
    const { outbox, open, upload, ends } = outboxWith('a', 'b');
    void outbox.send('receipt:1', ['a'], upload);
    void outbox.send('bill:2', ['b'], upload);
    expect(open).toHaveLength(1);
    await ends(READY);
    expect([outbox.getState().progress.has('receipt:1'), outbox.getState().progress.get('bill:2')]).toEqual([false, { position: 1, total: 1 }]);
    await ends(READY);
    expect(outbox.getState().progress.size).toBe(0);
  });

  it('whose upload breaks are as good as not arrived, and the next one still goes', async () => {
    const { outbox } = outboxWith('a', 'b');
    const upload = vi.fn(async (key: string): Promise<UploadEnd> => {
      if (key === 'a') throw new Error('broken');
      return READY;
    });
    expect(await outbox.send('receipt:1', ['a', 'b'], upload)).toBe(1);
    expect([stateOf(outbox, 'a'), outbox.isHeld('b')]).toEqual(['failed', false]);
  });

  it('that the phone has lost are asked for again, and those that somebody deleted are not', async () => {
    const { outbox, upload, ends } = outboxWith('a', 'b');
    const missing = outbox.send('receipt:1', ['a', 'b'], upload);
    await ends({ end: 'lost' });
    await ends({ end: 'gone' });
    expect(await missing).toBe(1);
    expect([outbox.getState().held.size, outbox.getState().uploads.size]).toEqual([0, 0]);
  });

  it('that are taken out while they wait are not sent', async () => {
    const { outbox, dropped, upload, ends } = outboxWith('a', 'b');
    const missing = outbox.send('receipt:1', ['a', 'b'], upload);
    outbox.letGo(['b']);
    expect(dropped).toEqual(['b']);
    await ends(READY);
    expect([await missing, upload.mock.calls.length, outbox.getState().progress.size]).toEqual([0, 1, 0]);
  });

  it('are all gone once somebody else is here, and nothing more is sent', async () => {
    const { outbox, dropped, upload, ends } = outboxWith('a', 'b', 'c');
    const missing = outbox.send('receipt:1', ['a', 'b'], upload);
    outbox.clear();
    expect(dropped.sort()).toEqual(['a', 'b', 'c']);
    await ends({ end: 'failed', problem: 'Signed out.' });
    // Nobody is told about the files of somebody else.
    expect([await missing, upload.mock.calls.length, outbox.getState().uploads.size, outbox.getState().held.size]).toEqual([0, 1, 0, 0]);
    outbox.hold('d', picked('d'));
    const next = outbox.send('receipt:9', ['d'], upload);
    await ends(READY);
    expect(await next).toBe(0);
  });

  it('are needed until they have arrived or nobody wants them, so that nothing else takes them away', async () => {
    const { outbox, upload, ends } = outboxWith();
    expect(outbox.isEmpty()).toBe(true);
    outbox.hold('a', picked('a'));
    expect(outbox.isEmpty()).toBe(false);
    void outbox.send('receipt:1', ['a'], upload);
    expect(outbox.isEmpty()).toBe(false);
    await ends({ end: 'failed', problem: 'No signal.' });
    expect(outbox.isEmpty()).toBe(false);
    void outbox.send('receipt:1', ['a'], upload);
    await ends(READY);
    expect(outbox.isEmpty()).toBe(true);
    outbox.hold('b', picked('b'));
    outbox.clear();
    expect(outbox.isEmpty()).toBe(true);
  });

  it('make room for another one that is picked in their place', () => {
    const { outbox, dropped } = outboxWith('a');
    outbox.hold('a', picked('other'));
    expect([dropped, outbox.getState().held.get('a')?.name]).toEqual([['a'], 'other']);
  });

  it('tell whoever listens about each change', () => {
    const { outbox } = outboxWith();
    const heard = vi.fn();
    const stop = outbox.subscribe(heard);
    outbox.hold('a', picked('a'));
    stop();
    outbox.letGo(['a']);
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
