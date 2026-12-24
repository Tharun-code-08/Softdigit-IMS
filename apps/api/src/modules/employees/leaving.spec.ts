import { hasLeft, leavesWithoutDay } from './leaving';

const working = { status: 'ACTIVE', isActive: true, exitDate: null } as const;
const day = new Date('2026-12-24');

describe('leaving', () => {
  it('means exited or archived, not on notice', () => {
    expect([working, { ...working, status: 'ON_NOTICE' as const }, { ...working, status: 'EXITED' as const }, { ...working, isActive: false }].map(hasLeft)).toEqual([false, false, true, true]);
  });

  it('needs a last day only with the change by which somebody leaves', () => {
    for (const left of [{ ...working, status: 'EXITED' as const }, { ...working, isActive: false }]) {
      expect(leavesWithoutDay(null, left)).toBe(true);
      expect(leavesWithoutDay(working, left)).toBe(true);
      // The day is taken off somebody who left some time ago.
      expect(leavesWithoutDay({ ...left, exitDate: day }, left)).toBe(false);
      expect(leavesWithoutDay(working, { ...left, exitDate: day })).toBe(false);
      // From before this rule.
      expect(leavesWithoutDay(left, left)).toBe(false);
      expect(leavesWithoutDay(left, { ...left, status: 'EXITED', isActive: false })).toBe(false);
      expect(leavesWithoutDay(left, working)).toBe(false);
    }
    expect(leavesWithoutDay(null, working)).toBe(false);
  });
});
