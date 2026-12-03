import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { membershipOfLoadedUser } from './testing/membership-mock';

jest.mock('bcrypt');

type Mock = jest.Mock;

function makeConfig(overrides: Record<string, unknown> = {}): ConfigService {
  const map: Record<string, unknown> = {
    BCRYPT_ROUNDS: 10,
    LOCKOUT_THRESHOLD: 3,
    LOCKOUT_DURATION_MIN: 15,
    JWT_REFRESH_EXPIRES: '7d',
    REFRESH_SECRET: 'refresh-secret-12345678901234567890123456789012',
    ...overrides,
  };
  return {
    get: jest.fn((key: string, def?: unknown) => map[key] ?? def),
    getOrThrow: jest.fn((key: string) => {
      if (map[key] === undefined) throw new Error(`missing ${key}`);
      return map[key];
    }),
  } as unknown as ConfigService;
}

function makeJwt(): JwtService {
  return {
    signAsync: jest.fn().mockResolvedValue('signed-token'),
    verifyAsync: jest.fn(),
  } as unknown as JwtService;
}

function makePrisma(overrides: Record<string, unknown> = {}) {
  const tx = {
    user: { update: jest.fn().mockResolvedValue({ failedLoginCount: 1 }) },
    session: { updateMany: jest.fn() },
  };
  const prisma = {
    // The session user lists the shops the person may act in (B6.1b).
    userShopAccess: { findMany: jest.fn().mockResolvedValue([]) },
    shop: { findMany: jest.fn().mockResolvedValue([]) },
    user: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    session: {
      findUnique: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
      update: jest.fn(),
    },
    companySetting: { findMany: jest.fn().mockResolvedValue([]) },
    $transaction: jest.fn(async (arg) => {
      if (Array.isArray(arg)) return Promise.all(arg);
      return arg(tx);
    }),
    ...overrides,
  } as Record<string, unknown> & { user: { findUnique: jest.Mock } };
  if (!('companyMembership' in overrides)) prisma.companyMembership = membershipOfLoadedUser(prisma);
  return prisma as unknown as ReturnType<typeof Object>;
}

const avatarStub = {} as never;

describe('AuthService.login lockout flow', () => {
  beforeEach(() => {
    (bcrypt.compare as Mock).mockReset();
    (bcrypt.hash as Mock).mockReset();
    (bcrypt.hash as Mock).mockResolvedValue('hashed-secret');
  });

  function userRow(overrides: Partial<Record<string, unknown>> = {}) {
    return {
      id: 'u1',
      email: 'a@b.com',
      passwordHash: 'h',
      isActive: true,
      failedLoginCount: 0,
      lockedUntil: null,
      role: { name: 'ADMIN', permissions: [] },
      shop: { id: 'shop1', companyId: 'company1' },
      shopId: 'shop1',
      ...overrides,
    };
  }

  it('rejects with the generic message when the email is unknown', async () => {
    const prisma = makePrisma() as any;
    prisma.user.findUnique.mockResolvedValue(null);
    const svc = new AuthService(prisma, makeJwt(), makeConfig(), avatarStub, { log: jest.fn().mockResolvedValue(undefined) } as never);
    await expect(svc.login({ email: 'x@y', password: 'p' } as never)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('blocks login when lockedUntil is in the future', async () => {
    const prisma = makePrisma() as any;
    prisma.user.findUnique.mockResolvedValue(
      userRow({ lockedUntil: new Date(Date.now() + 60_000) }),
    );
    const svc = new AuthService(prisma, makeJwt(), makeConfig(), avatarStub, { log: jest.fn().mockResolvedValue(undefined) } as never);
    await expect(svc.login({ email: 'a@b.com', password: 'p' } as never)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(bcrypt.compare).not.toHaveBeenCalled();
  });

  it('allows login again once lockedUntil is in the past', async () => {
    const prisma = makePrisma() as any;
    prisma.user.findUnique.mockResolvedValue(
      userRow({ lockedUntil: new Date(Date.now() - 60_000), failedLoginCount: 5 }),
    );
    (bcrypt.compare as Mock).mockResolvedValue(true);
    prisma.session.create.mockResolvedValue({ id: 'sess-1' });
    const svc = new AuthService(prisma, makeJwt(), makeConfig(), avatarStub, { log: jest.fn().mockResolvedValue(undefined) } as never);
    const result = await svc.login({ email: 'a@b.com', password: 'p' } as never);
    expect(result.accessToken).toBe('signed-token');
    // Reset path: failedLoginCount → 0 + lockedUntil → null
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ failedLoginCount: 0, lockedUntil: null }),
      }),
    );
  });

  it('increments failedLoginCount on a wrong password', async () => {
    const prisma = makePrisma() as any;
    prisma.user.findUnique.mockResolvedValue(userRow({ failedLoginCount: 1 }));
    prisma.$transaction.mockImplementationOnce(async (arg: (tx: any) => Promise<unknown>) =>
      arg({
        user: { update: jest.fn().mockResolvedValue({ failedLoginCount: 2 }) },
      }),
    );
    (bcrypt.compare as Mock).mockResolvedValue(false);
    const svc = new AuthService(prisma, makeJwt(), makeConfig(), avatarStub, { log: jest.fn().mockResolvedValue(undefined) } as never);
    await expect(svc.login({ email: 'a@b.com', password: 'wrong' } as never)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    const txArg = prisma.$transaction.mock.calls[0][0];
    const txMock = { user: { update: jest.fn().mockResolvedValue({ failedLoginCount: 2 }) } };
    await txArg(txMock);
    expect(txMock.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { failedLoginCount: { increment: 1 } },
      }),
    );
  });

  it('locks the account when failedLoginCount + 1 >= threshold', async () => {
    const prisma = makePrisma() as any;
    prisma.user.findUnique.mockResolvedValue(userRow({ failedLoginCount: 2 }));
    prisma.$transaction.mockImplementationOnce(async (arg: (tx: any) => Promise<unknown>) =>
      arg({
        user: {
          update: jest
            .fn()
            .mockResolvedValueOnce({ failedLoginCount: 3 })
            .mockResolvedValueOnce({ failedLoginCount: 3 }),
        },
      }),
    );
    (bcrypt.compare as Mock).mockResolvedValue(false);
    const svc = new AuthService(prisma, makeJwt(), makeConfig({ LOCKOUT_THRESHOLD: 3 }), avatarStub, { log: jest.fn().mockResolvedValue(undefined) } as never);
    await expect(svc.login({ email: 'a@b.com', password: 'wrong' } as never)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    const txArg = prisma.$transaction.mock.calls[0][0];
    const txUpdate = jest
      .fn()
      .mockResolvedValueOnce({ failedLoginCount: 3 })
      .mockResolvedValueOnce({ failedLoginCount: 3 });
    await txArg({ user: { update: txUpdate } });
    const lockCall = txUpdate.mock.calls[1][0];
    expect(lockCall.data.lockedUntil).toBeInstanceOf(Date);
    expect((lockCall.data.lockedUntil as Date).getTime()).toBeGreaterThan(Date.now());
  });

  it('applies progressively longer lockout windows after repeated lock cycles', async () => {
    const prisma = makePrisma() as any;
    prisma.user.findUnique.mockResolvedValue(userRow({ failedLoginCount: 5 }));
    prisma.$transaction.mockImplementationOnce(async (arg: (tx: any) => Promise<unknown>) =>
      arg({
        user: {
          update: jest
            .fn()
            .mockResolvedValueOnce({ failedLoginCount: 6 })
            .mockResolvedValueOnce({ failedLoginCount: 6 }),
        },
      }),
    );
    (bcrypt.compare as Mock).mockResolvedValue(false);
    const svc = new AuthService(prisma, makeJwt(), makeConfig({ LOCKOUT_THRESHOLD: 3 }), avatarStub, { log: jest.fn().mockResolvedValue(undefined) } as never);
    await expect(svc.login({ email: 'a@b.com', password: 'wrong' } as never)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    const txArg = prisma.$transaction.mock.calls[0][0];
    const txUpdate = jest
      .fn()
      .mockResolvedValueOnce({ failedLoginCount: 6 })
      .mockResolvedValueOnce({ failedLoginCount: 6 });
    await txArg({ user: { update: txUpdate } });
    const lockCall = txUpdate.mock.calls[1][0];
    const lockedUntil = lockCall.data.lockedUntil as Date;
    const deltaMs = lockedUntil.getTime() - Date.now();
    expect(deltaMs).toBeGreaterThan(15 * 60 * 1000);
  });

  it('does not leak whether the account exists vs is locked vs wrong-pw', async () => {
    const prisma = makePrisma() as any;
    prisma.user.findUnique.mockResolvedValue(null);
    const svc = new AuthService(prisma, makeJwt(), makeConfig(), avatarStub, { log: jest.fn().mockResolvedValue(undefined) } as never);
    let unknownMsg = '';
    try {
      await svc.login({ email: 'x@y', password: 'p' } as never);
    } catch (e) {
      unknownMsg = (e as Error).message;
    }

    prisma.user.findUnique.mockResolvedValue(
      userRow({ lockedUntil: new Date(Date.now() + 60_000) }),
    );
    let lockedMsg = '';
    try {
      await svc.login({ email: 'a@b.com', password: 'p' } as never);
    } catch (e) {
      lockedMsg = (e as Error).message;
    }
    expect(unknownMsg).toBe(lockedMsg);
  });

  it('extracts session id from a valid refresh token', async () => {
    const prisma = makePrisma() as any;
    const jwt = makeJwt() as any;
    jwt.verifyAsync.mockResolvedValue({ sub: 'u1', sid: 'sess-123', refreshId: 'r1' });
    const svc = new AuthService(prisma, jwt, makeConfig(), avatarStub, { log: jest.fn().mockResolvedValue(undefined) } as never);
    await expect(svc.getSessionIdFromRefreshToken('token')).resolves.toBe('sess-123');
  });

  it('returns null for invalid refresh tokens when extracting session id', async () => {
    const prisma = makePrisma() as any;
    const jwt = makeJwt() as any;
    jwt.verifyAsync.mockRejectedValue(new Error('bad token'));
    const svc = new AuthService(prisma, jwt, makeConfig(), avatarStub, { log: jest.fn().mockResolvedValue(undefined) } as never);
    await expect(svc.getSessionIdFromRefreshToken('bad')).resolves.toBeNull();
  });
});

// ASVS V6.3.1: a wrong current password on the change-password form counts toward the same lockout as sign-in, so
// someone holding a stolen access token cannot use this endpoint to guess the password.
describe('AuthService.updatePassword lockout', () => {
  beforeEach(() => {
    (bcrypt.compare as Mock).mockReset();
    (bcrypt.hash as Mock).mockReset();
    (bcrypt.hash as Mock).mockResolvedValue('hashed-secret');
  });
  const row = (overrides: Record<string, unknown> = {}) => ({ id: 'u1', passwordHash: 'h', isActive: true, failedLoginCount: 0, lockedUntil: null, ...overrides });
  const dto = { currentPassword: 'old', newPassword: 'a long new passphrase' } as never;
  const audit = { log: jest.fn().mockResolvedValue(undefined) } as never;

  it('counts a wrong current password and locks at the threshold', async () => {
    const prisma = makePrisma() as any;
    prisma.user.findUnique.mockResolvedValue(row({ failedLoginCount: 2 }));
    const txUpdate = jest.fn().mockResolvedValue({ failedLoginCount: 3 });
    prisma.$transaction.mockImplementationOnce(async (arg: (tx: any) => Promise<unknown>) => arg({ user: { update: txUpdate } }));
    (bcrypt.compare as Mock).mockResolvedValue(false);
    const svc = new AuthService(prisma, makeJwt(), makeConfig({ LOCKOUT_THRESHOLD: 3 }), avatarStub, audit);
    await expect(svc.updatePassword('u1', dto)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(txUpdate).toHaveBeenNthCalledWith(1, expect.objectContaining({ data: { failedLoginCount: { increment: 1 } } }));
    expect(txUpdate.mock.calls[1][0].data.lockedUntil).toBeInstanceOf(Date);
  });

  it('refuses with 429 while locked, without checking the password', async () => {
    const prisma = makePrisma() as any;
    prisma.user.findUnique.mockResolvedValue(row({ lockedUntil: new Date(Date.now() + 60_000) }));
    (bcrypt.compare as Mock).mockResolvedValue(true);
    const svc = new AuthService(prisma, makeJwt(), makeConfig(), avatarStub, audit);
    await expect(svc.updatePassword('u1', dto)).rejects.toMatchObject({ status: 429 });
    expect(bcrypt.compare).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('refuses a new password equal to the account email, without changing anything', async () => {
    const prisma = makePrisma() as any;
    prisma.user.findUnique.mockResolvedValue(row({ email: 'owner.person@example.com' }));
    (bcrypt.compare as Mock).mockResolvedValue(true);
    const svc = new AuthService(prisma, makeJwt(), makeConfig(), avatarStub, audit);
    await expect(svc.updatePassword('u1', { currentPassword: 'old', newPassword: 'owner.person@example.com' } as never)).rejects.toMatchObject({ status: 400 });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('changes the password, clears the counter and revokes every session when the current password is right', async () => {
    const prisma = makePrisma() as any;
    prisma.user.findUnique.mockResolvedValue(row({ failedLoginCount: 2 }));
    Object.assign(prisma, { trustedMfaDevice: { updateMany: jest.fn() }, trustedAppDevice: { updateMany: jest.fn() }, stepUpDevice: { deleteMany: jest.fn() } });
    (bcrypt.compare as Mock).mockResolvedValue(true);
    const svc = new AuthService(prisma, makeJwt(), makeConfig(), avatarStub, audit);
    await expect(svc.updatePassword('u1', dto)).resolves.toEqual({ ok: true });
    expect(prisma.user.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ failedLoginCount: 0, lockedUntil: null }) }));
    expect(prisma.session.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'u1', revokedAt: null } }));
  });
});

// ASVS V7.2.4: signing in again in a browser ends the session whose refresh cookie it still held.
describe('AuthService.revokeReplacedSession', () => {
  const audit = { log: jest.fn().mockResolvedValue(undefined) } as never;
  function setup(sids: Record<string, string | Error>) {
    const prisma = makePrisma() as any;
    const jwt = makeJwt() as any;
    jwt.verifyAsync.mockImplementation(async (token: string) => {
      const sid = sids[token];
      if (sid instanceof Error || sid === undefined) throw new Error('bad token');
      return { sub: 'u1', sid, refreshId: 'r' };
    });
    return { prisma, svc: new AuthService(prisma, jwt, makeConfig(), avatarStub, audit) };
  }

  it('revokes the previous session', async () => {
    const { prisma, svc } = setup({ old: 'sess-old', fresh: 'sess-new' });
    await svc.revokeReplacedSession('old', 'fresh');
    expect(prisma.session.updateMany).toHaveBeenCalledWith({ where: { id: 'sess-old', revokedAt: null }, data: { revokedAt: expect.any(Date) } });
  });

  it('does nothing without a cookie, with a forged or expired one, or when it names the new session', async () => {
    const { prisma, svc } = setup({ fresh: 'sess-new', same: 'sess-new', forged: new Error('x') });
    await svc.revokeReplacedSession(undefined, 'fresh');
    await svc.revokeReplacedSession('forged', 'fresh');
    await svc.revokeReplacedSession('same', 'fresh');
    expect(prisma.session.updateMany).not.toHaveBeenCalled();
  });
});
