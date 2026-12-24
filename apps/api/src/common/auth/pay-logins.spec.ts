import { RoleName } from '@prisma/client';
import { noEmailAddress } from './no-email';
import { assertMayTouchLogin, isOwnSignIn, loginProblem } from './pay-logins';

const PROVEN = new Date('2027-01-05T10:00:00Z');
const login = (more: object = {}) => ({ email: 'priya@example.com', mfaEnabled: true, mfaOwnSince: PROVEN, loginProvenAt: PROVEN, loginProvenFor: 'priya@example.com', ...more });

describe('what is missing before a login may open HR', () => {
  it.each([
    [null, {}],
    ['HR_NEEDS_EMAIL', { email: noEmailAddress() }],
    ['HR_NEEDS_OWN_PASSWORD', { loginProvenAt: null }],
    // Proven for another address.
    ['HR_NEEDS_OWN_PASSWORD', { loginProvenFor: 'somebody@example.com' }],
    ['HR_NEEDS_TWO_STEP', { mfaEnabled: false, mfaOwnSince: null }],
    // Turned on in another way than with the person's own password.
    ['HR_NEEDS_NEW_TWO_STEP', { mfaOwnSince: null }],
  ])('%s with %j', (problem, more) => {
    expect(loginProblem(login(more))).toBe(problem);
  });
});

describe('a sign-in with the own password', () => {
  const isOwn = (session: object | null, sessionId: string | null = 's1') => {
    const user = { email: 'priya@example.com', passwordChangedAt: PROVEN, loginProvenAt: PROVEN, loginProvenFor: 'priya@example.com' };
    return isOwnSignIn({ session: { findFirst: async () => session && { passwordSetAt: PROVEN, ...session, user: { ...user, ...('user' in session ? (session.user as object) : {}) } } } } as never, 'u1', sessionId);
  };

  it('is one with the password of now, for a login that is proven', async () => {
    expect(await isOwn({})).toBe(true);
    // The person chose another password later, knowing the one before.
    const later = new Date(PROVEN.getTime() + 60_000);
    expect(await isOwn({ passwordSetAt: later, user: { passwordChangedAt: later } })).toBe(true);
  });

  it.each([
    ['by number, Google or HR’s code', { passwordSetAt: null }],
    ['with the password from before, sent in the moment of the reset', { passwordSetAt: new Date(PROVEN.getTime() - 60_000) }],
    ['to a login that is not proven', { user: { loginProvenAt: null } }],
    ['that has ended', null],
  ])('is not one %s', async (_, session) => {
    expect(await isOwn(session)).toBe(false);
  });

  it('needs to know which sign-in it is', async () => {
    expect(await isOwn({}, null)).toBe(false);
  });
});

describe('who may touch a login', () => {
  const touch = (actor: RoleName, target: { role: RoleName; permissions?: string[]; isHr?: boolean; seesPay?: boolean | null; status?: string } | null) => {
    const membership = target && { status: target.status ?? 'ACTIVE', isHr: target.isHr ?? false, seesPay: target.seesPay ?? null, role: { name: target.role, permissions: target.permissions ?? [] } };
    const db = { companyMembership: { findUnique: async () => membership }, systemSetting: { findUnique: async () => null } };
    return assertMayTouchLogin(db as never, { role: actor, companyId: 'co-1' }, 'u1');
  };
  const refused = { status: 403, response: { code: 'OWNER_ONLY' } };

  it('the Owner touches every login', async () => {
    await expect(touch(RoleName.OWNER, { role: RoleName.SALES, isHr: true })).resolves.toBeUndefined();
  });

  it.each([
    { role: RoleName.OWNER },
    { role: RoleName.ACCOUNTANT, permissions: ['payroll:read'] },
    { role: RoleName.SALES, isHr: true },
    { role: RoleName.ADMIN, seesPay: true },
    { role: RoleName.VIEWER, permissions: ['employee:private'] },
    { role: RoleName.ACCOUNTANT, permissions: ['payroll:read'], status: 'SUSPENDED' },
  ])('nobody else touches %j', async (target) => {
    await expect(touch(RoleName.ADMIN, target)).rejects.toMatchObject(refused);
  });

  it.each([null, { role: RoleName.ACCOUNTANT, permissions: ['payroll:read'], status: 'REMOVED' }, { role: RoleName.SALES }, { role: RoleName.STAFF }, { role: RoleName.ACCOUNTANT, permissions: ['payroll:read'], seesPay: false }])('an Admin and HR touch %j', async (target) => {
    await expect(touch(RoleName.ADMIN, target)).resolves.toBeUndefined();
  });
});
