import { leaderGains, ledPeople, type TeamNode } from './teams';

const folder = (id: string, parentId: string | null, userId: string | null = null, isActive = true): TeamNode => ({ id, parentId, isGroup: true, isActive, userId });
const person = (userId: string, parentId: string | null): TeamNode => ({ id: `node-${userId}`, parentId, isGroup: false, isActive: true, userId });
/** South (led by lena) holds arun and the team Chennai (led by meera) with priya; ravi is in North. */
const TREE = [person('priya', 'chennai'), folder('chennai', 'south', 'meera'), folder('south', null, 'lena'), folder('north', null), person('arun', 'south'), person('ravi', 'north')];

describe('who leads whom', () => {
  it('a leader has their folder and the folders inside it, with the leaders of those', () => {
    expect(ledPeople(TREE, 'lena').sort()).toEqual(['arun', 'meera', 'priya']);
    expect(ledPeople(TREE, 'meera')).toEqual(['priya']);
  });
  it('nobody leads by being a sales person, or by a folder that is switched off', () => {
    expect(ledPeople(TREE, 'arun')).toEqual([]);
    expect(ledPeople([folder('south', null, 'lena', false), person('arun', 'south')], 'lena')).toEqual([]);
  });
  it('leaves out who is switched off, and a team that is switched off', () => {
    expect(ledPeople(TREE.map((one) => (one.id === 'node-arun' ? { ...one, isActive: false } : one)), 'lena').sort()).toEqual(['meera', 'priya']);
    expect(ledPeople(TREE.map((one) => (one.id === 'chennai' ? { ...one, isActive: false } : one)), 'lena')).toEqual(['arun']);
  });
  it('sees when a change gives a leader more people, and lets every other change be', () => {
    const change = (id: string, patch: Partial<TeamNode>) => TREE.map((one) => (one.id === id ? { ...one, ...patch } : one));
    expect(leaderGains(TREE, change('north', { userId: 'ravi' }))).toBe(false);
    expect(leaderGains(TREE, change('north', { userId: 'arun' }))).toBe(true);
    expect(leaderGains(TREE, change('node-ravi', { parentId: 'chennai' }))).toBe(true);
    expect(leaderGains(TREE, change('north', { parentId: 'south' }))).toBe(true);
    expect(leaderGains(TREE, change('node-priya', { parentId: 'north' }))).toBe(false);
    expect(leaderGains(TREE, change('chennai', { userId: null }))).toBe(false);
  });
});
