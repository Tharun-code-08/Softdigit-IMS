import { inPlaceOf, isFinal, staysWith, whoHasIt, whyNotTheirs, type Asked, type Manager, type People } from './request-turn';

const manager = (name: string, facts: Partial<Manager> = {}): Manager => ({ userId: name, hasLeft: false, isBlocked: false, isAway: false, ...facts });
const ravi = manager('ravi');
const meena = manager('meena');
const people = (facts: Partial<People> = {}): People => ({ managers: [ravi, meena], hr: { userId: 'hema', isOwner: false, isAway: false }, ...facts });
const asked = (facts: Partial<Asked> = {}): Asked => ({ path: 'MANAGER', person: { userId: 'arun', isOwner: false, worksForHr: false }, filedBy: null, isPastManagers: false, ...facts });

const HR = { as: 'HR', userId: 'hema' };
const OWNER = { as: 'OWNER', userId: null };
const isWith = (name: string) => ({ as: 'MANAGER', userId: name });

describe('who has a request', () => {
  it('the manager, or HR, as the company has chosen', () => {
    expect(whoHasIt(asked(), people())).toEqual(isWith('ravi'));
    expect(whoHasIt(asked({ path: 'MANAGER_THEN_HR' }), people())).toEqual(isWith('ravi'));
    expect(whoHasIt(asked({ path: 'HR_ONLY' }), people())).toEqual(HR);
  });

  it.each<[string, Manager]>([
    ['has left', manager('ravi', { hasLeft: true })],
    ['has no login that has joined', manager('ravi', { userId: null })],
    ['is blocked', manager('ravi', { isBlocked: true })],
    ['is on leave for the whole of today', manager('ravi', { isAway: true })],
  ])('the manager of the manager when the manager %s', (_, first) => {
    expect(whoHasIt(asked(), people({ managers: [first, meena] }))).toEqual(isWith('meena'));
  });

  it('nobody who sent it for the person, and never the person', () => {
    expect(whoHasIt(asked({ filedBy: 'ravi' }), people())).toEqual(isWith('meena'));
    expect(whoHasIt(asked(), people({ managers: [ravi, manager('arun')] }))).toEqual(isWith('ravi'));
    expect(whoHasIt(asked({ filedBy: 'ravi' }), people({ managers: [ravi, manager('arun')] }))).toEqual(HR);
    expect(whoHasIt(asked({ path: 'HR_ONLY', filedBy: 'hema' }), people())).toEqual(OWNER);
  });

  it.each(['MANAGER', 'MANAGER_THEN_HR'] as const)('HR when no manager fits, and then the Owner: %s', (path) => {
    expect(whoHasIt(asked({ path }), people({ managers: [] }))).toEqual(HR);
    expect(whoHasIt(asked({ path }), people({ managers: [], hr: { userId: 'hema', isOwner: false, isAway: true } }))).toEqual(OWNER);
    expect(whoHasIt(asked({ path }), people({ managers: [], hr: null }))).toEqual(OWNER);
  });

  it('nobody more than two steps up', () => {
    expect(whoHasIt(asked(), people({ managers: [manager('ravi', { isAway: true }), manager('meena', { isAway: true }), manager('kala')] }))).toEqual(HR);
  });

  it('the Owner, when an Owner stands for HR', () => {
    expect(whoHasIt(asked({ path: 'HR_ONLY' }), people({ hr: { userId: 'olga', isOwner: true, isAway: false } }))).toEqual(OWNER);
  });

  it.each(['MANAGER', 'HR_ONLY', 'MANAGER_THEN_HR'] as const)('HR and no manager any more once their turn is over: %s', (path) => {
    expect(whoHasIt(asked({ path, isPastManagers: true }), people())).toEqual(HR);
  });

  it.each(['MANAGER', 'HR_ONLY', 'MANAGER_THEN_HR'] as const)('always the Owner for somebody who works for HR: %s', (path) => {
    for (const isPastManagers of [false, true]) {
      expect(whoHasIt(asked({ path, isPastManagers, person: { userId: 'arun', isOwner: false, worksForHr: true } }), people())).toEqual(OWNER);
    }
  });

  it('nobody for an Owner, whose leave counts at once', () => {
    expect(whoHasIt(asked({ person: { userId: 'olga', isOwner: true, worksForHr: false } }), people())).toBeNull();
  });

  it('a manager for somebody without a login', () => {
    expect(whoHasIt(asked({ person: { userId: null, isOwner: false, worksForHr: false } }), people({ managers: [manager('x', { userId: null }), meena] }))).toEqual(isWith('meena'));
  });
});

describe('whether it stays with the one who has it', () => {
  const withMeena = { as: 'MANAGER', userId: 'meena' } as const;

  it('also when they are on leave now, and when the nearer manager is back', () => {
    expect(staysWith(withMeena, asked(), people({ managers: [ravi, manager('meena', { isAway: true })] }))).toBe(true);
    expect(staysWith({ as: 'HR', userId: 'hema' }, asked(), people({ hr: { userId: 'hema', isOwner: false, isAway: true } }))).toBe(true);
  });

  it.each<[string, People]>([
    ['has left', people({ managers: [ravi, manager('meena', { hasLeft: true })] })],
    ['is blocked', people({ managers: [ravi, manager('meena', { isBlocked: true })] })],
    ['is no manager of the person any more', people({ managers: [ravi] })],
  ])('not when the one who has it %s', (_, now) => {
    expect(staysWith(withMeena, asked(), now)).toBe(false);
  });

  it('not with HR when somebody else stands for HR now, and not with a manager once the person works for HR', () => {
    expect(staysWith({ as: 'HR', userId: 'hari' }, asked(), people())).toBe(false);
    expect(staysWith(withMeena, asked({ person: { userId: 'arun', isOwner: false, worksForHr: true } }), people())).toBe(false);
  });

  it('always with the Owner, also what an Owner asks for', () => {
    expect(staysWith({ as: 'OWNER', userId: null }, asked(), people())).toBe(true);
    const byOwner = asked({ person: { userId: 'olga', isOwner: true, worksForHr: false } });
    expect(staysWith({ as: 'OWNER', userId: null }, byOwner, people())).toBe(true);
    expect(staysWith(withMeena, byOwner, people())).toBe(false);
  });
});

describe('who may decide', () => {
  const request = { waitsFor: { as: 'MANAGER', userId: 'ravi' } as const, path: 'MANAGER_THEN_HR' as const, person: { userId: 'arun', isOwner: false, worksForHr: false } };
  const byManager = { userId: 'ravi', isOwner: false, decidesForHr: false, isOwn: false };
  const byHr = { userId: 'hema', isOwner: false, decidesForHr: true, isOwn: false };
  const byOwner = { userId: 'olga', isOwner: true, decidesForHr: true, isOwn: false };
  const ofHr = { ...request, waitsFor: { as: 'OWNER', userId: null } as const, person: { userId: 'hari', isOwner: false, worksForHr: true } };

  it('the one it waits for, and HR and the Owner at any time', () => {
    expect([byManager, byHr, byOwner].map((decider) => whyNotTheirs(request, decider))).toEqual([null, null, null]);
    expect(whyNotTheirs(request, { ...byManager, userId: 'meena' })).toBe('NOT_THEIRS');
  });

  it('not the manager any more once HR has it', () => {
    expect(whyNotTheirs({ ...request, waitsFor: { as: 'HR', userId: 'hema' } }, byManager)).toBe('NOT_THEIRS');
  });

  it('nobody about themself, also in HR', () => {
    expect(whyNotTheirs(request, { ...byHr, isOwn: true })).toBe('OWN_RECORD');
    expect(whyNotTheirs(ofHr, { ...byHr, isOwn: true })).toBe('OWN_RECORD');
  });

  it('only the Owner about somebody who works for HR, and a manager does not hear that', () => {
    expect([byHr, byManager, byOwner].map((decider) => whyNotTheirs(ofHr, decider))).toEqual(['OWNER_ONLY', 'NOT_THEIRS', null]);
  });

  it('only the Owner about somebody who got the HR role while the manager had the request', () => {
    expect([byManager, byHr, byOwner].map((decider) => whyNotTheirs({ ...request, person: ofHr.person }, decider))).toEqual(['OWNER_ONLY', 'OWNER_ONLY', null]);
  });

  it('a yes of the manager is not the last word where HR comes after it', () => {
    expect(isFinal(request, byManager, 'APPROVED')).toBe(false);
    expect(isFinal(request, byManager, 'REJECTED')).toBe(true);
    expect(isFinal({ ...request, path: 'MANAGER' }, byManager, 'APPROVED')).toBe(true);
  });

  it('a yes of HR or the Owner is, also in the turn of the manager and when they are the manager', () => {
    expect([byHr, byOwner, { ...byManager, decidesForHr: true }].map((decider) => isFinal(request, decider, 'APPROVED'))).toEqual([true, true, true]);
    expect(isFinal({ ...request, waitsFor: { as: 'HR', userId: 'hema' } }, byHr, 'APPROVED')).toBe(true);
  });

  it('names the manager in whose place somebody decided', () => {
    expect([byManager, byHr, byOwner].map((decider) => inPlaceOf(request, decider))).toEqual([null, 'ravi', 'ravi']);
    expect(inPlaceOf({ ...request, waitsFor: { as: 'HR', userId: 'hema' } }, byOwner)).toBeNull();
  });
});
