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
  createdAt: minutesAgo(600), expiresAt: null, hrCodeAt: null as Date | null, client: null as string | null, secondStep: null as string | null,
  restoredFromId: null as string | null,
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
      // Opening HR asks for no code: an old sign-in that never typed one is open too.
      ['OPEN', { createdAt: minutesAgo(8000), hrCodeAt: null }],
      ['TWO_STEP_REQUIRED', { user: { ...OWN_LOGIN, mfaEnabled: false, mfaEnrolledAt: null } }],
      ['SIGN_IN_AGAIN', { user: { ...OWN_LOGIN, mfaEnrolledAt: minutesAgo(5) } }],
      ['OPEN', { user: { ...OWN_LOGIN, mfaEnrolledAt: null } }],
    ])('%s with %j', async (state, session) => {
      expect(await door(session).door.look(user())).toMatchObject({ state });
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
      expect(await door(session).door.look(user({ role: RoleName.SALES, isHr: true }))).toMatchObject({ state });
      if (login.mfaEnabled !== false) expect(await door(session).door.look(user())).toMatchObject({ state: 'OPEN' });
    });

    describe('in a phone app', () => {
      const onPhone = user({ appDeviceId: 'phone-1' });

      it('is never open in the HR app, nor in an app it does not know, whatever the sign-in says', async () => {
        for (const client of ['hr-app', 'some-app', null]) expect(await door({ client, secondStep: 'app' }).door.look(onPhone)).toMatchObject({ state: 'WEBSITE_ONLY' });
      });

      it.each(['app', 'phone', 'backup'])('opens in the app of the business after a second step with %s', async (secondStep) => {
        expect(await door({ client: 'mobile-app', secondStep }).door.look(onPhone)).toMatchObject({ state: 'OPEN' });
      });

      it('asks for a new sign-in when this one says nothing about a second step', async () => {
        expect(await door({ client: 'mobile-app' }).door.look(onPhone)).toMatchObject({ state: 'SIGN_IN_AGAIN', codeUntil: null });
      });

      it('asks for another way to sign in when number and code were the same phone', async () => {
        const { door: there } = door({ client: 'mobile-app', secondStep: 'same_phone', hrCodeAt: minutesAgo(1) });
        expect(await there.look(onPhone)).toMatchObject({ state: 'OTHER_SIGN_IN_REQUIRED', codeUntil: null });
      });

      it('asks for that on the website too: the sign-in says it, whatever app finished it', async () => {
        expect(await door({ client: null, secondStep: 'same_phone' }).door.look(user())).toMatchObject({ state: 'OTHER_SIGN_IN_REQUIRED' });
      });

      it('asks for everything the website asks for', async () => {
        const session = (login: object) => ({ client: 'mobile-app', secondStep: 'app', user: { ...OWN_LOGIN, ...login } });
        const hr = user({ appDeviceId: 'phone-1', role: RoleName.STAFF, isHr: true });
        expect(await door(session({ mfaEnabled: false })).door.look(onPhone)).toMatchObject({ state: 'TWO_STEP_REQUIRED' });
        expect(await door(session({ mfaEnrolledAt: minutesAgo(5) })).door.look(onPhone)).toMatchObject({ state: 'SIGN_IN_AGAIN' });
        expect(await door(session({ loginProvenAt: null })).door.look(hr)).toMatchObject({ state: 'OWN_PASSWORD_REQUIRED' });
        expect(await door(session({ mfaOwnSince: null })).door.look(hr)).toMatchObject({ state: 'NEW_TWO_STEP_REQUIRED' });
      });
    });

    it('asks nothing new of the website and the desktop app, whose sign-ins name no second step from before', async () => {
      expect(await door({ client: null, secondStep: null }).door.look(user())).toMatchObject({ state: 'OPEN' });
    });

    it.each([['no sign-in in the token', user({ sessionId: undefined }), {}], ['an ended sign-in', user(), null], ['a sign-in past its end', user(), { expiresAt: minutesAgo(1) as never }]])(
      'asks the website to renew with %s', async (_, person, session) => {
        await expect(door(session).door.look(person)).rejects.toMatchObject({ status: 401 });
      },
    );

    it('lets every sign-in add a way to sign in but the one by number and code to the same number', async () => {
      for (const secondStep of ['app', 'backup', 'phone', null]) await expect(door({ secondStep }).door.assertMayAddWayIn(user())).resolves.toBeUndefined();
      await expect(door({ secondStep: 'same_phone' }).door.assertMayAddWayIn(user())).rejects.toMatchObject({ status: 403, response: { code: 'SIGN_IN_OTHER_WAY' } });
    });

    it('tells it beforehand too, by the same rules', async () => {
      const signedInLongAgo = { client: 'mobile-app', secondStep: null };
      for (const [session, may] of [[{ secondStep: 'app' }, true], [{ secondStep: 'same_phone' }, false], [signedInLongAgo, false], [null, true]] as const) {
        expect(await door(session).door.mayAddWayIn(user())).toBe(may);
      }
      expect(await door({ secondStep: 'same_phone' }).door.mayAddWayIn(user({ sessionId: undefined }))).toBe(true);
    });

    it('asks a phone whose sign-in kept no second step to sign in once more, unless two-step came later', async () => {
      const enrolled = (at: Date | null, mfaEnabled = true) => ({ client: 'mobile-app', secondStep: null, user: { ...OWN_LOGIN, mfaEnabled, mfaEnrolledAt: at } });
      for (const at of [minutesAgo(9000), null]) await expect(door(enrolled(at)).door.assertMayAddWayIn(user())).rejects.toMatchObject({ status: 403, response: { code: 'SIGN_IN_AGAIN' } });
      await expect(door(enrolled(minutesAgo(5))).door.assertMayAddWayIn(user())).resolves.toBeUndefined();
      await expect(door(enrolled(null, false)).door.assertMayAddWayIn(user())).resolves.toBeUndefined();
    });

    it('asks the same of a sign-in that came back by itself on a new phone, also without two-step, and keeps HR closed', async () => {
      const cameBack = { client: 'mobile-app', restoredFromId: 's0' };
      for (const login of [OWN_LOGIN, { ...OWN_LOGIN, mfaEnabled: false, mfaEnrolledAt: null }]) {
        const { door: there } = door({ ...cameBack, user: login });
        await expect(there.assertMayAddWayIn(user())).rejects.toMatchObject({ status: 403, response: { code: 'SIGN_IN_AGAIN' } });
        expect(await there.mayAddWayIn(user())).toBe(false);
      }
      expect(await door(cameBack).door.look(user({ appDeviceId: 'phone-1' }))).toMatchObject({ state: 'SIGN_IN_AGAIN' });
    });

    it('lets somebody without an email add one all the same: they have no other way to sign in', async () => {
      await expect(door({ secondStep: 'same_phone', user: { ...OWN_LOGIN, email: noEmailAddress() } }).door.assertMayAddWayIn(user())).resolves.toBeUndefined();
    });

    it('says until when a fresh code counts', async () => {
      expect(await door({ hrCodeAt: minutesAgo(4) }).door.look(user())).toMatchObject({ codeUntil: minutesAgo(-1) });
      expect(await door({ hrCodeAt: minutesAgo(5) }).door.look(user())).toMatchObject({ codeUntil: null });
    });
  });

});
