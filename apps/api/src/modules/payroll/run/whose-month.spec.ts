import { RoleName } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { assertOwnersRuns, belongs, isLastWay, isOwners, seesOwnersRuns, type WhoseMonth } from './whose-month';

const HR = { id: 'hr', ownerOnly: false };
const OWNER = { id: 'owner', ownerOnly: true };
const [byHr, byOwner] = [HR, OWNER].map(({ id, ownerOnly }) => ({ runId: id, ownerOnly }));
const whose = (more: Partial<WhoseMonth>): WhoseMonth => ({ isHidden: false, taken: undefined, isLastWay: false, ...more });
/** Shown again, and still in the draft of the Owner. */
const shownAgain = (isHrFinished: boolean) => whose({ isLastWay: isLastWay({ isHidden: false, inOwnersDraft: true, isHrFinished }) });

describe('whose the month of a person is', () => {
  it.each<[string, WhoseMonth, 'HR' | 'OWNER']>([
    ['everybody is paid by HR', whose({}), 'HR'],
    ['somebody who is hidden is paid by the Owner', whose({ isHidden: true }), 'OWNER'],
    ['approved by HR, and hidden afterwards', whose({ isHidden: true, taken: byHr }), 'HR'],
    ['finished by the Owner, and shown afterwards', whose({ taken: byOwner }), 'OWNER'],
    ['finished by the Owner', whose({ isHidden: true, taken: byOwner }), 'OWNER'],
    ['shown again while both runs are drafts', shownAgain(false), 'HR'],
    ['shown again after the run of HR was finished', shownAgain(true), 'OWNER'],
    ['shown again after it, and the draft of the Owner has gone to review', { ...shownAgain(true), taken: byOwner }, 'OWNER'],
  ])('%s', (_, month, by) => {
    expect(isOwners(month)).toBe(by === 'OWNER');
    // In exactly one of the two.
    expect([HR, OWNER].filter((run) => belongs(month, run))).toEqual([by === 'HR' ? HR : OWNER]);
  });

  it('a month that is taken is in no other run of the same kind, nor in one that is not made yet', () => {
    expect(belongs(whose({ taken: byHr }), { id: 'another', ownerOnly: false })).toBe(false);
    expect(belongs(whose({ isHidden: true, taken: byOwner }), { id: null, ownerOnly: true })).toBe(false);
    expect(belongs(whose({ isHidden: true }), { id: null, ownerOnly: true })).toBe(true);
  });

  it('only the Owner knows of the own runs, signed in and not by a key or support access', () => {
    const owner = { role: RoleName.OWNER } as RequestUser;
    const others: RequestUser[] = [
      ...[RoleName.ADMIN, RoleName.ACCOUNTANT, RoleName.SALES].map((role) => ({ ...owner, role, isHr: true, seesPay: true })), { ...owner, apiKeyId: 'k' }, { ...owner, supportSessionId: 's' },
    ];
    expect([owner, ...others].map(seesOwnersRuns)).toEqual([true, false, false, false, false, false]);
    expect(() => assertOwnersRuns(owner)).not.toThrow();
    for (const user of others) expect(() => assertOwnersRuns(user)).toThrow('Only the Owner makes a run for people whose pay is hidden.');
  });

  it('there is a last way only for somebody who is shown and whom the draft of the Owner holds', () => {
    expect(isLastWay({ isHidden: true, inOwnersDraft: true, isHrFinished: true })).toBe(false);
    expect(isLastWay({ isHidden: false, inOwnersDraft: false, isHrFinished: true })).toBe(false);
  });
});
