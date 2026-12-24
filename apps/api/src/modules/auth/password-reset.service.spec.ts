import { BadRequestException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PasswordResetService } from './password-reset.service';

// The real one, watched: a test counts how often a code is compared.
jest.mock('bcrypt', () => {
  const real = jest.requireActual<typeof import('bcrypt')>('bcrypt');
  return { ...real, compare: jest.fn(real.compare) };
});

function makeService() {
  const tx = {
    passwordResetRequest: {
      findFirst: jest.fn(),
      create: jest.fn(),
      delete: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
    },
    user: {
      findUnique: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    session: {
      updateMany: jest.fn(),
    },
    signupIntent: { updateMany: jest.fn() },
    authChallenge: { updateMany: jest.fn() },
    trustedMfaDevice: { updateMany: jest.fn() },
    trustedAppDevice: { updateMany: jest.fn() },
    stepUpDevice: { deleteMany: jest.fn() },
  } as any;

  const prisma = {
    ...tx,
    $transaction: jest.fn(async (work: ((client: typeof tx) => Promise<unknown>) | unknown[]) => {
      if (typeof work === 'function') {
        return work(tx);
      }
      return Promise.all(work);
    }),
  } as any;

  const config = {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'BCRYPT_ROUNDS') return 10;
      if (key === 'TURNSTILE_SECRET_KEY') return undefined;
      return fallback;
    }),
  } as any;

  const mail = {
    isConfigured: jest.fn(() => true),
    sendPasswordResetOtp: jest.fn(),
    sendPasswordResetLink: jest.fn(),
  } as any;

  const auth = {
    issueSessionForUser: jest.fn(),
  } as any;

  const mfa = {
    createLoginChallenge: jest.fn(async (userId: string, email: string) => ({ mfaRequired: true, challengeToken: 'challenge', email, userId })),
  } as any;

  const service = new PasswordResetService(prisma, config, mail, auth, mfa);
  return { service, prisma, tx, config, mail, auth, mfa };
}

describe('PasswordResetService', () => {
  it('stores only a hashed OTP and sends a generic success response', async () => {
    const { service, tx, mail } = makeService();
    tx.passwordResetRequest.findFirst.mockResolvedValue(null);
    tx.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'user@example.com',
      name: 'Alex',
      isActive: true,
    });
    tx.passwordResetRequest.updateMany.mockResolvedValue({ count: 0 });
    tx.passwordResetRequest.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: 'reset-1',
      ...data,
    }));
    mail.sendPasswordResetOtp.mockResolvedValue({ messageId: 'mail-1' });

    const result = await service.requestReset({ email: 'user@example.com', method: 'otp' }, {});

    expect(result.ok).toBe(true);
    expect(mail.sendPasswordResetOtp).toHaveBeenCalledTimes(1);
    expect(tx.passwordResetRequest.create).toHaveBeenCalledTimes(1);
    const createArgs = tx.passwordResetRequest.create.mock.calls[0][0].data;
    expect(createArgs.otpHash).toEqual(expect.any(String));
    expect(createArgs.linkTokenHash).toBeNull();
    expect(createArgs.otpHash).not.toBe('123456');
  });

  it('stores only a hashed magic link token', async () => {
    const { service, tx, mail } = makeService();
    tx.passwordResetRequest.findFirst.mockResolvedValue(null);
    tx.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'user@example.com',
      name: 'Alex',
      isActive: true,
    });
    tx.passwordResetRequest.updateMany.mockResolvedValue({ count: 0 });
    tx.passwordResetRequest.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: 'reset-2',
      ...data,
    }));
    mail.sendPasswordResetLink.mockResolvedValue({ messageId: 'mail-2' });

    await service.requestReset({ email: 'user@example.com', method: 'magic_link' }, {});

    expect(mail.sendPasswordResetLink).toHaveBeenCalledTimes(1);
    const createArgs = tx.passwordResetRequest.create.mock.calls[0][0].data;
    expect(createArgs.linkTokenHash).toEqual(expect.any(String));
    expect(createArgs.otpHash).toBeNull();
  });

  it('returns the same generic success response for an unknown email', async () => {
    const { service, tx, mail } = makeService();
    tx.passwordResetRequest.findFirst.mockResolvedValue(null);
    tx.user.findUnique.mockResolvedValue(null);

    const result = await service.requestReset({ email: 'missing@example.com', method: 'otp' }, {});

    expect(result.ok).toBe(true);
    expect(mail.sendPasswordResetOtp).not.toHaveBeenCalled();
    expect(tx.passwordResetRequest.create).not.toHaveBeenCalled();
  });

  it('suppresses duplicate requests inside the cooldown window', async () => {
    const { service, tx, mail } = makeService();
    tx.passwordResetRequest.findFirst.mockResolvedValue({
      id: 'recent-1',
      lastSentAt: new Date(),
      consumedAt: null,
      expiresAt: new Date(Date.now() + 5 * 60_000),
    });

    const result = await service.requestReset({ email: 'user@example.com', method: 'otp' }, {});

    expect(result.ok).toBe(true);
    expect(tx.user.findUnique).not.toHaveBeenCalled();
    expect(mail.sendPasswordResetOtp).not.toHaveBeenCalled();
  });

  it('a code burnt by wrong guesses does not buy a fresh one inside the cooldown', async () => {
    const { service, tx, mail } = makeService();
    tx.passwordResetRequest.findFirst.mockResolvedValue({ id: 'burnt-1' });

    await service.requestReset({ email: 'User@Example.com', method: 'otp' }, {});

    // The cooldown looks at every recent request for the email, used up or not, any method.
    expect(tx.passwordResetRequest.findFirst.mock.calls[0][0].where).toEqual({ email: 'user@example.com', createdAt: { gt: expect.any(Date) } });
    expect(mail.sendPasswordResetOtp).not.toHaveBeenCalled();
  });

  it('sends at most five reset emails an hour to one address', async () => {
    const { service, tx, mail } = makeService();
    tx.passwordResetRequest.findFirst.mockResolvedValue(null);
    tx.passwordResetRequest.count.mockResolvedValue(5);
    tx.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'user@example.com', name: 'Alex', isActive: true });

    const result = await service.requestReset({ email: 'user@example.com', method: 'otp' }, {});

    expect(result.ok).toBe(true);
    expect(tx.passwordResetRequest.create).not.toHaveBeenCalled();
    expect(mail.sendPasswordResetOtp).not.toHaveBeenCalled();
  });

  it.each([
    ['ten in ten minutes', 600_000, 10],
    ['fifty in a day', 86_400_000, 50],
  ])('sends one connection no more than %s, and says nothing about it', async (_name, windowMs, limit) => {
    const { service, tx, mail } = makeService();
    tx.passwordResetRequest.findFirst.mockResolvedValue(null);
    tx.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'user@example.com', name: 'Alex', isActive: true });
    tx.passwordResetRequest.create.mockResolvedValue({ id: 'reset-1' });
    let sent = limit - 1;
    tx.passwordResetRequest.count.mockImplementation(async ({ where }: { where: { requestedIp?: string; createdAt: { gt: Date } } }) => {
      const window = Date.now() - where.createdAt.gt.getTime();
      return where.requestedIp === '203.0.113.7' && Math.abs(window - windowMs) < 5_000 ? sent : 0;
    });

    const known = await service.requestReset({ email: 'user@example.com', method: 'otp' }, { ip: '203.0.113.7' });
    expect(mail.sendPasswordResetOtp).toHaveBeenCalledTimes(1);
    sent = limit;
    expect(await service.requestReset({ email: 'user@example.com', method: 'otp' }, { ip: '203.0.113.7' })).toEqual(known);
    expect(mail.sendPasswordResetOtp).toHaveBeenCalledTimes(1);
  });

  it('an account with an authenticator gets the login challenge after a reset, not a session', async () => {
    const { service, tx, auth, mfa } = makeService();
    tx.passwordResetRequest.findFirst.mockResolvedValue({
      id: 'otp-mfa',
      userId: 'user-1',
      email: 'user@example.com',
      otpHash: await bcrypt.hash('654321', 10),
      attemptCount: 0,
      consumedAt: null,
      expiresAt: new Date(Date.now() + 5 * 60_000),
      user: { id: 'user-1', email: 'user@example.com', isActive: true, mfaEnabled: true },
    });
    tx.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'user@example.com', isActive: true });
    tx.passwordResetRequest.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.completeOtp({ email: 'user@example.com', otp: '654321', newPassword: 'NewSecure123!' }, { ip: '127.0.0.1' });

    expect(tx.user.updateMany).toHaveBeenCalled();
    expect(auth.issueSessionForUser).not.toHaveBeenCalled();
    expect(mfa.createLoginChallenge).toHaveBeenCalledWith('user-1', 'user@example.com', { ip: '127.0.0.1', passwordSetAt: expect.any(Date) });
    expect(result).toMatchObject({ mfaRequired: true, challengeToken: 'challenge' });
  });

  it('blocks OTP brute-force after the fifth failed attempt', async () => {
    const { service, tx } = makeService();
    const otpHash = await bcrypt.hash('654321', 10);
    tx.passwordResetRequest.findFirst.mockResolvedValue({
      id: 'otp-1',
      userId: 'user-1',
      email: 'user@example.com',
      otpHash,
      attemptCount: 4,
      consumedAt: null,
      expiresAt: new Date(Date.now() + 5 * 60_000),
      user: { id: 'user-1', isActive: true },
    });
    tx.passwordResetRequest.updateMany
      .mockResolvedValueOnce({ count: 1 }) // attempt reserved
      .mockResolvedValueOnce({ count: 1 }); // limit reached: request consumed

    await expect(
      service.completeOtp(
        {
          email: 'user@example.com',
          otp: '123456',
          newPassword: 'NewSecure123!',
        },
        {},
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(tx.passwordResetRequest.updateMany).toHaveBeenNthCalledWith(1, {
      where: { id: 'otp-1', consumedAt: null, attemptCount: { lt: 5 } },
      data: { attemptCount: { increment: 1 } },
    });
    expect(tx.passwordResetRequest.updateMany).toHaveBeenNthCalledWith(2, {
      where: { id: 'otp-1', consumedAt: null, attemptCount: { gte: 5 } },
      data: { consumedAt: expect.any(Date) },
    });
  });

  it('rejects an OTP attempt when a parallel guess already used the last attempt', async () => {
    const { service, tx } = makeService();
    tx.passwordResetRequest.findFirst.mockResolvedValue({
      id: 'otp-3',
      userId: 'user-1',
      email: 'user@example.com',
      otpHash: await bcrypt.hash('654321', 10),
      attemptCount: 4,
      consumedAt: null,
      expiresAt: new Date(Date.now() + 5 * 60_000),
      user: { id: 'user-1', isActive: true },
    });
    tx.passwordResetRequest.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(
      service.completeOtp({ email: 'user@example.com', otp: '654321', newPassword: 'NewSecure123!' }, {}),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.user.updateMany).not.toHaveBeenCalled();
  });

  it('consumes the OTP reset, revokes sessions, and signs in after success', async () => {
    const { service, tx, auth } = makeService();
    const otpHash = await bcrypt.hash('654321', 10);
    tx.passwordResetRequest.findFirst.mockResolvedValue({
      id: 'otp-2',
      userId: 'user-1',
      email: 'user@example.com',
      otpHash,
      attemptCount: 0,
      consumedAt: null,
      expiresAt: new Date(Date.now() + 5 * 60_000),
      user: { id: 'user-1', isActive: true },
    });
    tx.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'user@example.com',
      isActive: true,
    });
    tx.passwordResetRequest.updateMany
      .mockResolvedValueOnce({ count: 1 }) // attempt reserved
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    tx.session.updateMany.mockResolvedValue({ count: 3 });
    auth.issueSessionForUser.mockResolvedValue({
      accessToken: 'access',
      refreshCookieValue: 'refresh',
      user: { id: 'user-1' },
    });

    const result = await service.completeOtp(
      {
        email: 'user@example.com',
        otp: '654321',
        newPassword: 'NewSecure123!',
      },
      { ip: '127.0.0.1', userAgent: 'Jest' },
    );

    expect(tx.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'user-1', OR: [{ loginProvenAt: null }, { loginProvenFor: null }, { loginProvenFor: { not: 'user@example.com' } }] },
      data: { loginProvenAt: expect.any(Date), loginProvenFor: 'user@example.com', mfaOwnSince: null },
    });
    expect(tx.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'user-1', email: 'user@example.com' },
      data: expect.objectContaining({
        passwordHash: expect.any(String),
        passwordChangedAt: expect.any(Date),
        failedLoginCount: 0,
        lockedUntil: null,
      }),
    });
    expect(tx.session.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
    expect(tx.signupIntent.updateMany).toHaveBeenCalledWith({ where: { userId: 'user-1' }, data: { expiresAt: expect.any(Date), pkceVerifier: null, securityVerifiedAt: null } });
    expect(tx.authChallenge.updateMany).toHaveBeenCalledWith({ where: { userId: 'user-1', consumedAt: null }, data: { consumedAt: expect.any(Date) } });
    expect(tx.trustedMfaDevice.updateMany).toHaveBeenCalledWith({ where: { userId: 'user-1', revokedAt: null }, data: { revokedAt: expect.any(Date) } });
    expect(auth.issueSessionForUser).toHaveBeenCalledWith('user-1', {
      ip: '127.0.0.1',
      userAgent: 'Jest',
      passwordSetAt: expect.any(Date),
    });
    expect((result as { accessToken: string }).accessToken).toBe('access');
  });

  describe('from the phone app', () => {
    const open = async (extra: Record<string, unknown> = {}) => ({
      id: 'otp-app',
      userId: 'user-1',
      email: 'user@example.com',
      otpHash: await bcrypt.hash('654321', 10),
      attemptCount: 0,
      consumedAt: null,
      expiresAt: new Date(Date.now() + 5 * 60_000),
      user: { id: 'user-1', email: 'user@example.com', isActive: true, mfaEnabled: false },
      ...extra,
    });
    const dto = (otp: string) => ({ email: 'User@Example.com ', otp, newPassword: 'NewSecure123!' });
    const reason = (error: unknown) => (error as BadRequestException).getResponse();

    it('is its own step, beside that of the website', async () => {
      const { service, tx, config, auth } = makeService();
      config.get.mockImplementation((key: string, fallback?: unknown) => (key === 'TURNSTILE_SECRET_KEY' ? 'secret' : key === 'BCRYPT_ROUNDS' ? 10 : fallback));
      tx.passwordResetRequest.findFirst.mockResolvedValue(await open());
      tx.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'user@example.com', isActive: true });
      tx.passwordResetRequest.updateMany.mockResolvedValue({ count: 1 });
      auth.issueSessionForUser.mockResolvedValue({ accessToken: 'access' });

      await expect(service.completeOtp(dto('654321'), {})).rejects.toThrow('Captcha verification failed');
      expect(tx.user.updateMany).not.toHaveBeenCalled();

      await expect(service.completeOtpInApp(dto('654321'), { client: 'hr-app' })).resolves.toEqual({ accessToken: 'access' });
      // The password, and the proof that the login is the person's own.
      expect(tx.user.updateMany).toHaveBeenCalledTimes(2);
      expect(auth.issueSessionForUser).toHaveBeenCalledWith('user-1', { client: 'hr-app', passwordSetAt: expect.any(Date) });
    });

    it('refuses a code that went to an address the account no longer has', async () => {
      const { service, tx, auth } = makeService();
      tx.passwordResetRequest.findFirst.mockResolvedValue(await open());
      tx.user.findUnique.mockResolvedValue({ id: 'user-1', email: 'now@example.com', isActive: true });
      tx.passwordResetRequest.updateMany.mockResolvedValue({ count: 1 });
      tx.user.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.completeOtpInApp(dto('654321'), {})).rejects.toBeInstanceOf(BadRequestException);
      expect(auth.issueSessionForUser).not.toHaveBeenCalled();
    });

    it('gives one reason for a wrong, ended, used-up and unknown code', async () => {
      const cases: Array<[string, Record<string, unknown> | null, number]> = [
        ['wrong', await open(), 1],
        ['too old', await open({ expiresAt: new Date(Date.now() - 1000) }), 1],
        ['no tries left', await open({ attemptCount: 5 }), 1],
        ['the last try went to somebody else', await open({ attemptCount: 4 }), 0],
        ['closed account', await open({ user: { id: 'user-1', isActive: false } }), 1],
        ['nobody asked, or no such email', null, 1],
      ];
      const compare = jest.mocked(bcrypt.compare);
      const answers: unknown[] = [];
      for (const [name, found, count] of cases) {
        const { service, tx } = makeService();
        tx.passwordResetRequest.findFirst.mockResolvedValue(found);
        tx.passwordResetRequest.updateMany.mockResolvedValue({ count });
        compare.mockClear();
        const error = await service.completeOtpInApp(dto('111111'), {}).then(() => null, (e: unknown) => e);
        expect(error).toBeInstanceOf(BadRequestException);
        answers.push(reason(error));
        // The same work each time, so the time it takes says nothing either.
        expect([name, compare.mock.calls.length]).toEqual([name, 1]);
        expect(tx.user.updateMany).not.toHaveBeenCalled();
      }
      expect(answers[0]).toMatchObject({ statusCode: 400, code: 'RESET_CODE_REFUSED' });
      expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
    });

    it('keeps a fault of the server a fault, not a refused code', async () => {
      const { service, tx } = makeService();
      tx.passwordResetRequest.findFirst.mockRejectedValue(new Error('no database'));
      await expect(service.completeOtpInApp(dto('111111'), {})).rejects.toThrow('no database');
    });
  });

  it('treats a magic link as single-use', async () => {
    const { service, tx, auth } = makeService();
    tx.passwordResetRequest.findFirst
      .mockResolvedValueOnce({
        id: 'link-1',
        userId: 'user-1',
        email: 'user@example.com',
        linkTokenHash: 'hash',
        consumedAt: null,
        expiresAt: new Date(Date.now() + 5 * 60_000),
        user: { id: 'user-1', isActive: true },
      })
      .mockResolvedValueOnce(null);
    tx.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'user@example.com',
      isActive: true,
    });
    tx.passwordResetRequest.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    tx.session.updateMany.mockResolvedValue({ count: 2 });
    auth.issueSessionForUser.mockResolvedValue({
      accessToken: 'access',
      refreshCookieValue: 'refresh',
      user: { id: 'user-1' },
    });

    await service.completeMagicLink(
      { token: 'plain-token', newPassword: 'NewSecure123!' },
      {},
    );

    await expect(
      service.completeMagicLink(
        { token: 'plain-token', newPassword: 'NewSecure123!' },
        {},
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
