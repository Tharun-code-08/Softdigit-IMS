import { describe, expect, it } from 'vitest';
import { readPicks, recentKey, withoutPick, withPick, type RecentPick } from './recent-picks';

const pick = (id: string): RecentPick => ({ id, title: `Name ${id}` });

describe('whom somebody has picked lately', () => {
  it('has the newest first, each one once, and five at most', () => {
    const five = ['1', '2', '3', '4', '5'].map(pick);
    expect(withPick(five, pick('3')).map(({ id }) => id)).toEqual(['3', '1', '2', '4', '5']);
    expect(withPick(five, pick('6')).map(({ id }) => id)).toEqual(['6', '1', '2', '3', '4']);
    expect(withPick([pick('1')], { id: '1', title: 'New name' })).toEqual([{ id: '1', title: 'New name' }]);
    expect(withoutPick(five, '1')).toHaveLength(4);
  });

  it('keeps no more of them than the name', () => {
    expect(withPick([], { ...pick('1'), phone: '98' } as RecentPick)).toEqual([pick('1')]);
  });

  it('belongs to one person in one company', () => {
    expect([recentKey('customer', { id: 'u1', companyId: 'A' }), recentKey('customer', { id: 'u1' }), recentKey('customer', null)]).toEqual(['recent-picks:A:customer:u1', 'recent-picks:none:customer:u1', null]);
  });

  it('is empty when what was kept cannot be read', () => {
    for (const raw of [null, 'no json', '{}', '[1, null, {"id": 1}]']) expect(readPicks(raw)).toEqual([]);
    expect(readPicks(JSON.stringify([pick('1'), { id: '2' }]))).toEqual([pick('1')]);
  });
});
