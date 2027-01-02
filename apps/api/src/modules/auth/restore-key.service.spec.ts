import { ForbiddenException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { RestoreKeyService } from './restore-key.service';
import { MADE_UP_CERTIFICATE, MadeUpRestoreKey } from './testing/made-up-restore-key.testing';

type Key = { id: string; sessionId: string; credentialId: string; publicKey: string; lastUsedAt: Date | null };
const BEGAN = new Date(Date.now() - 30 * 24 * 3600_000);
const SESSION = {
  id: 's1', userId: 'u1', client: 'mobile-app', deviceId: 'old-phone', activeCompanyId: 'c1', authMethod: 'google', secondStep: 'app', passwordSetAt: new Date(),
  createdAt: BEGAN, lastSeenAt: new Date(), expiresAt: new Date(Date.now() + 3600_000), revokedAt: null, user: { id: 'u1', email: 'asha@example.com' },
};
const OWNER = { id: 'u1', role: RoleName.OWNER, sessionId: 's1' } as RequestUser;
const OLD_PHONE = { client: 'mobile-app' as const, deviceId: 'old-phone' };
const NEW_PHONE = { client: 'mobile-app' as const, deviceId: 'new-phone' };

/** One sign-in on the old phone, and the keys made for it. */
function setup({ roleNow = RoleName.OWNER as RoleName, toldAlready = false } = {}) {
  const keys: Key[] = [];
  const restoreKey = {
    createMany: jest.fn(async ({ data }: { data: Array<Omit<Key, 'id' | 'lastUsedAt'>> }) => data.forEach((one) => keys.push({ id: `k${keys.length + 1}`, lastUsedAt: null, ...one }))),
    findUniqueOrThrow: jest.fn(async ({ where }: { where: { credentialId: string } }) => keys.find((key) => key.credentialId === where.credentialId)),
    findUnique: jest.fn(async ({ where }: { where: { credentialId: string } }) => {
      const key = keys.find((one) => one.credentialId === where.credentialId);
      return key ? { ...key, session: SESSION } : null;
    }),
    findMany: jest.fn().mockResolvedValue([]),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  };
  const prisma = {
    restoreKey,
    session: { findFirst: jest.fn(async ({ where }: { where: { restoredFromId?: string } }) => (where.restoredFromId ? (toldAlready ? { id: 's2' } : null) : SESSION)) },
    companyMembership: { findUnique: jest.fn().mockResolvedValue({ role: { name: roleNow } }) },
    $transaction: jest.fn(async (work: (tx: unknown) => unknown) => work({ restoreKey })),
  };
  const auth = {
    sessionPolicy: jest.fn().mockResolvedValue({ idleTimeoutHours: 0, maxSessionsPerUser: 0 }),
    issueSessionForUser: jest.fn().mockResolvedValue({ accessToken: 'access', refreshCookieValue: 'renewal', sessionId: 's2', user: { id: 'u1' } }),
  };
  const phoneSignIn = { noticeIfNewPhone: jest.fn().mockResolvedValue(undefined) };
  const service = new RestoreKeyService(prisma as never, new ConfigService({ JWT_SECRET: 'unit-test-secret-of-32-characters!' }), auth as never, phoneSignIn as never);
  const makeKey = async () => {
    const key = new MadeUpRestoreKey();
    await service.keep(OWNER, key.make(await service.options(OWNER, OLD_PHONE)), OLD_PHONE);
    return key;
  };
  const open = (key: MadeUpRestoreKey, instead: Parameters<MadeUpRestoreKey['use']>[1] = {}) => service.restore(key.use(service.start(NEW_PHONE), instead), NEW_PHONE, null);
  return { makeKey, open, auth, phoneSignIn };
}

describe('a sign-in that comes back on a new phone', () => {
  const before = process.env.MOBILE_APP_CERTS;
  let warned: jest.SpyInstance;
  beforeEach(() => {
    process.env.MOBILE_APP_CERTS = MADE_UP_CERTIFICATE;
    warned = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => warned.mockRestore());
  afterAll(() => {
    if (before === undefined) delete process.env.MOBILE_APP_CERTS;
    else process.env.MOBILE_APP_CERTS = before;
  });

  it('takes over how and when the person signed in and the company, and says nothing of a password or a second step', async () => {
    const { makeKey, open, auth } = setup();
    await expect(open(await makeKey())).resolves.toEqual({ accessToken: 'access', refreshToken: 'renewal', user: { id: 'u1' } });
    expect(auth.issueSessionForUser.mock.calls).toEqual([['u1', { ...NEW_PHONE, method: 'google', restoredFrom: { id: 's1', createdAt: BEGAN } }, 'c1']]);
  });

  it('counts refusals by their reason and logs nothing of the key', async () => {
    const { makeKey, open } = setup();
    const key = await makeKey();
    for (let i = 0; i < 2; i += 1) await expect(open(key, { origin: 'android:apk-key-hash:another' })).rejects.toMatchObject({ status: 401, response: { code: 'RESTORE_REFUSED' } });
    await expect(open(key, { service: 'example.com' })).rejects.toMatchObject({ status: 401 });
    const lines = warned.mock.calls.map(([line]) => line as string);
    expect(lines.map((line) => JSON.parse(line) as object)).toEqual([
      { event: 'RESTORE_REFUSED', reason: 'origin', sinceStart: 1, userId: 'u1' },
      { event: 'RESTORE_REFUSED', reason: 'origin', sinceStart: 2, userId: 'u1' },
      { event: 'RESTORE_REFUSED', reason: 'service', sinceStart: 1, userId: 'u1' },
    ]);
    expect(lines.join()).not.toContain(key.id);
  });

  it('is over for somebody whose login became a staff login', async () => {
    const { makeKey, open, auth } = setup({ roleNow: RoleName.STAFF });
    await expect(open(await makeKey())).rejects.toMatchObject({ status: 401, response: { code: 'RESTORE_REFUSED' } });
    expect(auth.issueSessionForUser).not.toHaveBeenCalled();
  });

  it('is told once for each move, never when it was refused, and a mail that fails stops nothing', async () => {
    const first = setup();
    first.phoneSignIn.noticeIfNewPhone.mockRejectedValue(new Error('no mail'));
    await opens(first);
    expect(first.phoneSignIn.noticeIfNewPhone.mock.calls).toEqual([['u1', NEW_PHONE, null, 'restore']]);

    const again = setup({ toldAlready: true });
    await opens(again);
    expect(again.phoneSignIn.noticeIfNewPhone).not.toHaveBeenCalled();

    const suspended = setup();
    suspended.auth.issueSessionForUser.mockRejectedValue(new ForbiddenException({ statusCode: 403, code: 'WORKSPACE_SUSPENDED' }));
    await expect(suspended.open(await suspended.makeKey())).rejects.toMatchObject({ status: 403, response: { code: 'WORKSPACE_SUSPENDED' } });
    expect(suspended.phoneSignIn.noticeIfNewPhone).not.toHaveBeenCalled();
  });
});

async function opens({ makeKey, open }: ReturnType<typeof setup>): Promise<void> {
  await expect(open(await makeKey())).resolves.toMatchObject({ accessToken: 'access' });
}
