import { describe, expect, it } from 'vitest';
import { afterTurn, asWaitingRow, holdOf, isBeingRead, isOld, isToLookUp, LONGEST_READING_MS, nextPaper, ownerOf, PaperBox, standOf, type Paper, type PaperFiles } from './paper-box';

const NOW = Date.parse('2027-01-10T10:00:00.000Z');
const HOUR = 60 * 60_000;
const paper = (key: string, over: Partial<Paper> = {}): Paper => ({
  key, owner: ownerOf('u1', 'A'), companyId: 'A', shopId: null, chatId: null, note: '', pages: [{ name: 'photo.jpg', type: 'image/jpeg', size: 10 }], takenAt: NOW - HOUR, state: 'waiting', ...over,
});
const next = (papers: readonly Paper[], more: { draftId?: string | null; tried?: readonly string[] } = {}) => nextPaper(papers, { now: NOW, draftId: more.draftId ?? null, tried: new Set(more.tried) })?.key ?? null;

describe('which paper goes next', () => {
  it('is the oldest that waits, once in a round', () => {
    const papers = [paper('later'), paper('first', { takenAt: NOW - 2 * HOUR }), paper('refused', { state: 'refused', takenAt: 1 }), paper('read', { state: 'reading', takenAt: 1 })];
    expect([next(papers), next(papers, { tried: ['first'] }), next(papers, { tried: ['first', 'later'] })]).toEqual(['first', 'later', null]);
  });

  it('is none that is a day old, unless the person wants it', () => {
    const old = paper('old', { takenAt: NOW - 24 * HOUR });
    expect([isOld(old, NOW), isOld({ ...old, takenAt: old.takenAt + 1 }, NOW), isOld({ ...old, isWanted: true }, NOW)]).toEqual([true, false, false]);
    expect([next([old]), next([{ ...old, isWanted: true }])]).toEqual([null, 'old']);
  });

  it('is none that would take the place of a draft without a word of the person, and their word holds for that draft only', () => {
    const papers = [paper('a'), paper('b', { over: 'd1' })];
    expect([next(papers, { draftId: 'd1' }), next(papers, { draftId: 'd2' }), next(papers)]).toEqual(['b', null, 'a']);
  });

  it('waits while another one is read, but not for ever', () => {
    const read = paper('read', { state: 'reading', readingSince: NOW });
    expect([isBeingRead(read, NOW), isBeingRead(read, NOW + LONGEST_READING_MS), isBeingRead(paper('a'), NOW)]).toEqual([true, false, false]);
  });
});

describe('what is known of a paper', () => {
  it('is asked for when it is read, and when a send had no answer', () => {
    expect([paper('a'), paper('b', { unanswered: true }), paper('c', { state: 'reading' }), paper('d', { state: 'refused', unanswered: true }), paper('e', { state: 'failed' })].map(isToLookUp)).toEqual([false, true, true, false, false]);
  });

  it('follows from how its turn stands', () => {
    expect((['pending', 'complete', 'blocked', 'stopped', 'failed'] as const).map(afterTurn)).toEqual(['reading', 'over', 'over', 'over', 'failed']);
  });

  it('counts as waiting only until the server has it', () => {
    const states = (['waiting', 'refused', 'reading', 'failed'] as const).map((state) => asWaitingRow(paper('a', { state })).state);
    expect(states).toEqual(['pending', 'conflict', 'done', 'done']);
    expect(asWaitingRow(paper('a', { unanswered: true }))).toEqual({ owner: 'u1:A', companyId: 'A', state: 'pending', unanswered: true });
  });
});

describe('what is said of a paper that waits', () => {
  const stand = (one: Paper, more: Partial<Parameters<typeof standOf>[1]> = {}) => standOf(one, { now: NOW, isSending: false, hold: null, draftId: null, isAnotherRead: false, ...more });

  it('is the first thing in its way', () => {
    expect(stand(paper('a'))).toBe('waiting');
    expect(stand(paper('a'), { isSending: true, hold: 'off' })).toBe('sending');
    expect((['refused', 'reading', 'failed'] as const).map((state) => stand(paper('a', { state, takenAt: 1 }), { hold: 'off' }))).toEqual(['refused', 'reading', 'failed']);
    expect(stand(paper('a', { takenAt: 1 }), { draftId: 'd1' })).toBe('old');
    expect(stand(paper('a'), { hold: 'allowance', draftId: 'd1' })).toBe('allowance');
    expect(stand(paper('a'), { isAnotherRead: true, draftId: 'd1' })).toBe('next');
    expect([stand(paper('a'), { draftId: 'd1' }), stand(paper('a', { over: 'd1' }), { draftId: 'd1' }), stand(paper('a', { over: 'd1' }), { draftId: 'd2' })]).toEqual(['draft', 'waiting', 'draft']);
  });

  it('says why none can be read', () => {
    const holds = [[true, true, true], [false, true, true], [false, false, true], [false, false, false]].map(([isOff, hasEnded, isUsedUp]) => holdOf({ isOff, hasEnded, isUsedUp }));
    expect(holds).toEqual(['off', 'ended', 'allowance', null]);
  });
});

/** A phone with a store and folders. */
function phone() {
  const stored = new Map<string, string>();
  const folders = new Set<string>();
  const problem: { inStore?: Error; inFiles?: Error } = {};
  const files: PaperFiles = {
    keep: async (key, photos) => {
      folders.add(key);
      if (problem.inFiles) throw problem.inFiles;
      return photos.map(({ name, type }) => ({ name, type, size: 1 }));
    },
    remove: (key) => void folders.delete(key),
    folders: () => [...folders],
  };
  const storage = {
    getItem: async (key: string) => stored.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      if (problem.inStore) throw problem.inStore;
      stored.set(key, value);
    },
  };
  let changes = 0;
  return { stored, folders, problem, box: new PaperBox(storage, 'papers', files, () => void (changes += 1)), changes: () => changes };
}
const photos = [{ uri: 'cache/1.jpg', name: 'photo.jpg', type: 'image/jpeg' }];
const added = (key: string, over: Partial<Paper> = {}) => {
  const { pages: _pages, ...rest } = paper(key, over);
  return rest;
};

describe('the box of papers', () => {
  it('keeps the pages with the paper, once for each key, and takes both away', async () => {
    const { box, folders, changes } = phone();
    await Promise.all([box.add(added('a'), photos), box.add(added('a'), photos), box.add(added('b'), photos)]);
    expect([(await box.list()).map(({ key, pages }) => [key, pages.length]), [...folders], changes()]).toEqual([[['a', 1], ['b', 1]], ['a', 'b'], 2]);
    await box.removeWhere(({ key }) => key === 'a');
    expect([(await box.list()).map(({ key }) => key), [...folders]]).toEqual([['b'], ['b']]);
  });

  it('leaves nothing behind when the pages or the row cannot be written, and says so', async () => {
    for (const where of ['inFiles', 'inStore'] as const) {
      const { box, folders, problem } = phone();
      problem[where] = new Error('No room');
      await expect(box.add(added('a'), photos)).rejects.toThrow('No room');
      expect([await box.list(), folders.size]).toEqual([[], 0]);
    }
  });

  it('changes a paper that is there, and makes none of one that is gone', async () => {
    const { box } = phone();
    await box.add(added('a'), photos);
    await box.set('a', { state: 'reading', turnId: 't1', unanswered: undefined });
    await box.set('gone', { state: 'reading' });
    expect((await box.list()).map(({ key, state, turnId }) => [key, state, turnId])).toEqual([['a', 'reading', 't1']]);
  });

  const WEEK = 7 * 24 * HOUR;
  it('takes away what is a week old and pages without a paper, at the start of the app', async () => {
    const { box, folders } = phone();
    await box.add(added('new'), photos);
    await box.add(added('failed', { takenAt: NOW - WEEK, state: 'failed' }), photos);
    await box.add(added('read', { takenAt: NOW - WEEK, state: 'reading', readingSince: NOW - LONGEST_READING_MS }), photos);
    await box.add(added('read now', { takenAt: NOW - WEEK, state: 'reading', readingSince: NOW - 1 }), photos);
    folders.add('left behind');
    await box.tidy(NOW, ownerOf('u1', 'A'));
    expect([(await box.list()).map(({ key }) => key), [...folders]]).toEqual([['new', 'read now'], ['new', 'read now']]);
  });

  it('takes none away that the server does not have before its person could say for a day whether it is needed', async () => {
    const { box } = phone();
    const old = { takenAt: NOW - WEEK };
    await box.add(added('waits', old), photos);
    await box.add(added('refused', { ...old, state: 'refused' }), photos);
    await box.add(added('wanted', { ...old, isWanted: true }), photos);
    await box.add(added('hers', { ...old, owner: ownerOf('u2', 'A') }), photos);
    await box.add(added('elsewhere', { ...old, owner: ownerOf('u1', 'B') }), photos);
    const startAt = async (now: number, owner: string | null) => {
      await box.tidy(now, owner);
      return (await box.list()).map(({ key }) => key);
    };
    const all = ['waits', 'refused', 'wanted', 'hers', 'elsewhere'];
    expect(await startAt(NOW, null)).toEqual(all);
    expect(await startAt(NOW, ownerOf('u1', 'A'))).toEqual(all);
    expect(await startAt(NOW + 24 * HOUR - 1, ownerOf('u1', 'A'))).toEqual(all);
    expect(await startAt(NOW + 24 * HOUR, ownerOf('u1', 'A'))).toEqual(['wanted', 'hers', 'elsewhere']);
  });

  it('takes no page away when the list cannot be read', async () => {
    const { box, folders, stored } = phone();
    await box.add(added('a'), photos);
    stored.set('papers', 'broken');
    await expect(box.tidy(NOW, null)).rejects.toThrow();
    expect([...folders]).toEqual(['a']);
  });
});
