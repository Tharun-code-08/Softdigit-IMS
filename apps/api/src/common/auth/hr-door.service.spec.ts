import { RoleName } from '@prisma/client';
import type { RequestUser } from '../types/request-user';
import { HrDoor } from './hr-door.service';
import { noEmailAddress } from './no-email';
import { HrOffice } from './hr-office.service';

const NOW = new Date('2027-01-05T10:00:00Z');
const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);
const user = (more: Partial<RequestUser> = {}) => ({ id: 'u1', companyId: 'co-1', role: RoleName.OWNER, permissions: ['payroll:read'], sessionId: 's1', ...more }) as RequestUser;
const OWN_LOGIN = {
  email: 'priya@example.com', loginProvenAt: minutesAgo(9500) as Date | null, loginProvenFor: 'priya@example.com' as string | null,
  mfaEnabled: true, mfaEnrolledAt: minutesAgo(9000) as Date | null, mfaOwnSince: minutesAgo(9000) as Date | null,
};
const SESSION = {
  createdAt: minutesAgo(600), expiresAt: null, hrUsedAt: minutesAgo(10), hrCodeAt: null as Date | null,
  user: OWN_LOGIN,
};

function door(session: Partial<typeof SESSION> | null = {}, isOn = true) {
  const prisma = { session: { findFirst: jest.fn().mockResolvedValue(session && { ...SESSION, ...session }), updateMany: jest.fn().mockResolvedValue({ count: 1 }) } };
  return { prisma, door: new HrDoor(prisma as never, new HrOffice({ isEnabled: async () => isOn } as never)) };
}

describe('HrDoor', () => {
  beforeEach(() => jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate'] }));
  afterEach(() => jest.useRealTimers());

  describe('who has to pass', () => {
    const applies = (person: RequestUser, isOn: boolean) => door({}, isOn).door.appliesTo(person);

    it('nobody while the company has no HR role', async () => {
      expect(await applies(user(), false)).toBe(false);
      expect(await applies(user({ role: RoleName.ACCOUNTANT }), false)).toBe(false);
    });

    it('the Owner, HR and everybody who sees salaries or bank numbers', async () => {
      expect(await applies(user({ permissions: [] }), true)).toBe(true);
      expect(await applies(user({ role: RoleName.SALES, permissions: [], isHr: true }), true)).toBe(true);
      expect(await applies(user({ role: RoleName.ACCOUNTANT }), true)).toBe(true);
      expect(await applies(user({ role: RoleName.VIEWER, permissions: ['employee:private'] }), true)).toBe(true);
    });

    it('not an Admin who sees no salaries', async () => {
      expect(await applies(user({ role: RoleName.ADMIN, permissions: ['employee:read', 'employee:write'] }), true)).toBe(false);
    });

    it('whoever has rights from the Owner, also after the company was switched off', async () => {
      expect(await applies(user({ role: RoleName.SALES, isHr: true }), false)).toBe(true);
      expect(await applies(user({ role: RoleName.ADMIN, seesPay: true }), false)).toBe(true);
    });
  });

  describe('how it stands', () => {
    it.each([
      ['OPEN', {}],
      ['OPEN', { hrUsedAt: minutesAgo(30) }],
      ['LOCKED', { hrUsedAt: minutesAgo(30.1) }],
      ['LOCKED', { hrUsedAt: null as never }],
      ['TWO_STEP_REQUIRED', { user: { ...OWN_LOGIN, mfaEnabled: false, mfaEnrolledAt: null } }],
      ['SIGN_IN_AGAIN', { user: { ...OWN_LOGIN, mfaEnrolledAt: minutesAgo(5) } }],
      ['OPEN', { user: { ...OWN_LOGIN, mfaEnrolledAt: null } }],
    ])('%s with %j', async (state, session) => {
      expect(await door(session).door.look(user(), 0)).toMatchObject({ state });
    });

    it.each([
      ['EMAIL_REQUIRED', { email: noEmailAddress() }],
      ['OWN_PASSWORD_REQUIRED', { loginProvenAt: null }],
      ['OWN_PASSWORD_REQUIRED', { loginProvenFor: 'old@example.com' }],
      ['TWO_STEP_REQUIRED', { mfaEnabled: false }],
      ['NEW_TWO_STEP_REQUIRED', { mfaOwnSince: null }],
      ['OPEN', {}],
    ] as [string, { email?: string; loginProvenAt?: null; loginProvenFor?: string; mfaEnabled?: boolean; mfaOwnSince?: null }][])('%s for somebody in HR with %j; the Owner’s login nobody else can change', async (state, login) => {
      const session = { user: { ...OWN_LOGIN, ...login } };
      expect(await door(session).door.look(user({ role: RoleName.SALES, isHr: true }), 0)).toMatchObject({ state });
      if (login.mfaEnabled !== false) expect(await door(session).door.look(user(), 0)).toMatchObject({ state: 'OPEN' });
    });

    it('is never open for a phone app, whatever its sign-in says', async () => {
      expect(await door().door.look(user({ appDeviceId: 'phone-1' }), 0)).toMatchObject({ state: 'WEBSITE_ONLY' });
    });

    it.each([['no sign-in in the token', user({ sessionId: undefined }), {}], ['an ended sign-in', user(), null], ['a sign-in past its end', user(), { expiresAt: minutesAgo(1) as never }]])(
      'asks the website to renew with %s', async (_, person, session) => {
        await expect(door(session).door.look(person, 0)).rejects.toMatchObject({ status: 401 });
      },
    );

    it('says until when a fresh code counts', async () => {
      expect(await door({ hrCodeAt: minutesAgo(4) }).door.look(user(), 0)).toMatchObject({ codeUntil: minutesAgo(-1) });
      expect(await door({ hrCodeAt: minutesAgo(5) }).door.look(user(), 0)).toMatchObject({ codeUntil: null });
    });
  });

  describe('what counts as a use', () => {
    const usedAt = async (idleMs?: number, session: Partial<typeof SESSION> = {}) => {
      const made = door(session);
      const view = await made.door.look(user(), idleMs);
      return { saved: made.prisma.session.updateMany.mock.calls[0]?.[0].data.hrUsedAt, openUntil: view.openUntil };
    };

    it('a request of somebody who is there', async () => {
      expect(await usedAt(0)).toEqual({ saved: NOW, openUntil: minutesAgo(-30) });
    });

    it('a request in the background, only as far as the last touch', async () => {
      expect(await usedAt(4 * 60_000)).toEqual({ saved: minutesAgo(4), openUntil: minutesAgo(-26) });
      expect(await usedAt(25 * 60_000)).toEqual({ saved: undefined, openUntil: minutesAgo(-20) });
    });

    it('not a look, and at most one use a minute', async () => {
      expect((await usedAt()).saved).toBeUndefined();
      expect((await usedAt(0, { hrUsedAt: minutesAgo(0.5) })).saved).toBeUndefined();
    });

    it('does not open what is locked', async () => {
      expect((await usedAt(0, { hrUsedAt: minutesAgo(31) })).saved).toBeUndefined();
    });
  });
});
