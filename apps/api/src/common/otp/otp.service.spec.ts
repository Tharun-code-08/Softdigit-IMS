import { ConfigService } from '@nestjs/config';
import { DummyOtpProvider } from './dummy-otp.provider';
import { createHash } from 'crypto';
import { CHALLENGE_LIMITS, OTP_MAX_ATTEMPTS, OtpService } from './otp.service';
import { otpProviderProblem } from '../../config/env.validation';

const PHONE = '+919876543210';

function setup(config: Record<string, unknown> = { OTP_PROVIDER: 'dummy', NODE_ENV: 'test' }) {
  const prisma = {
    phoneVerification: {
      findFirst: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      create: jest.fn().mockResolvedValue({ id: 'new' }),
      update: jest.fn(),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUnique: jest.fn().mockResolvedValue(null),
    },
    $executeRaw: jest.fn(),
    $transaction: jest.fn((work: (tx: unknown) => Promise<unknown>): Promise<unknown> => work(prisma)),
  };
  return { service: new OtpService(prisma as never, new ConfigService(config)), prisma };
}

describe('OtpService', () => {
  it('is unavailable without a provider, so the trial stays off', async () => {
    const { service } = setup({ NODE_ENV: 'test' });
    expect(service.available()).toBe(false);
    await expect(service.sendVerification('u1', PHONE, 'TRIAL')).rejects.toThrow('not available');
  });

  it('never runs the dummy provider in production, even if configured', () => {
    const { service } = setup({ OTP_PROVIDER: 'dummy', NODE_ENV: 'production' });
    expect(service.available()).toBe(false);
    expect(() => new DummyOtpProvider('production', '000000')).toThrow('cannot run in production');
  });

  it('env validation refuses OTP_PROVIDER=dummy in production (no override exists)', () => {
    expect(otpProviderProblem({ NODE_ENV: 'production', OTP_PROVIDER: 'dummy' })).toMatch(/cannot run in production/);
    expect(otpProviderProblem({ NODE_ENV: 'production', OTP_PROVIDER: 'dummy', OTP_ALLOW_DUMMY_IN_PRODUCTION: 'true' })).toMatch(/cannot run in production/);
    expect(otpProviderProblem({ NODE_ENV: 'development', OTP_PROVIDER: 'dummy' })).toBeNull();
    expect(otpProviderProblem({ NODE_ENV: 'production' })).toBeNull();
  });

  it('sends a code bound to the user, phone, purpose and an expiry, replacing earlier ones', async () => {
    const { service, prisma } = setup();
    expect(service.isTestMode()).toBe(true);
    await service.sendVerification('u1', PHONE, 'TRIAL');
    expect(prisma.phoneVerification.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ userId: 'u1', purpose: 'TRIAL', verifiedAt: null }) }));
    expect(prisma.phoneVerification.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: 'u1', phoneE164: PHONE, purpose: 'TRIAL', provider: 'dummy', expiresAt: expect.any(Date) }), select: { id: true } });
    expect(prisma.phoneVerification.update).toHaveBeenCalledWith({ where: { id: 'new' }, data: { codeHash: expect.any(String), providerRef: null } });
  });

  it('enforces the resend cooldown', async () => {
    const { service, prisma } = setup();
    prisma.phoneVerification.findFirst.mockResolvedValue({ sentAt: new Date(Date.now() - 10_000) });
    await expect(service.sendVerification('u1', PHONE, 'TRIAL')).rejects.toMatchObject({
      message: expect.stringMatching(/wait \d+ seconds/), response: { statusCode: 429, code: 'CODE_LIMIT', details: { retryAfterSeconds: expect.any(Number) } },
    });
    expect(prisma.phoneVerification.create).not.toHaveBeenCalled();
  });

  it('does not make a used code wait: signing in again straight away sends a new one', async () => {
    const { service, prisma } = setup();
    prisma.phoneVerification.findFirst.mockResolvedValue({ sentAt: new Date(Date.now() - 10_000), verifiedAt: new Date() });
    await service.sendVerification('u1', PHONE, 'MFA');
    expect(prisma.phoneVerification.create).toHaveBeenCalled();
    // The hourly limit still counts it.
    prisma.phoneVerification.count.mockResolvedValueOnce(5).mockResolvedValueOnce(5);
    await expect(service.sendVerification('u1', PHONE, 'MFA')).rejects.toMatchObject({ message: expect.stringContaining('Too many codes'), response: { code: 'CODE_LIMIT', details: { retryAfterSeconds: 3600 } } });
  });

  it.each([[5, 0], [0, 5]])('caps codes per hour (user %i, phone %i)', async (byUser, byPhone) => {
    const { service, prisma } = setup();
    prisma.phoneVerification.count.mockResolvedValueOnce(byUser).mockResolvedValueOnce(byPhone);
    await expect(service.sendVerification('u1', PHONE, 'TRIAL')).rejects.toThrow('Too many codes');
  });

  describe('a code sent with no captcha before it', () => {
    type Counted = { where: { ip?: string | { not: null }; sentAt: { gt: Date } } };
    const FROM = '10.0.0.9';
    const send = (service: OtpService) => service.sendVerification('u1', PHONE, 'TRIAL', 'sms', FROM);
    /** How many codes the counts find: from this network in ten minutes and in a day, and from all networks in a day. */
    const counts = (prisma: ReturnType<typeof setup>['prisma'], found: { tenMinutes?: number; day?: number; all?: number }) =>
      prisma.phoneVerification.count.mockImplementation(async ({ where }: Counted) => {
        if (where.ip === FROM) return (Date.now() - where.sentAt.gt.getTime() > 3_600_000 ? found.day : found.tenMinutes) ?? 0;
        return where.ip ? (found.all ?? 0) : 0;
      });

    it('stores the network it came from, and takes it in turn', async () => {
      const { service, prisma } = setup();
      await send(service);
      expect(prisma.phoneVerification.create.mock.calls[0][0].data).toMatchObject({ purpose: 'TRIAL', ip: FROM });
      // The number, the address, the account and the day.
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(4);
    });

    it.each([
      ['ten minutes', { tenMinutes: CHALLENGE_LIMITS.ip.perTenMinutes }, 600],
      ['day', { day: CHALLENGE_LIMITS.ip.perDay }, 3600],
    ])('is limited for one network in a %s', async (_label, found, retryAfterSeconds) => {
      const { service, prisma } = setup();
      counts(prisma, found);
      await expect(send(service)).rejects.toMatchObject({ response: { statusCode: 429, code: 'CODE_LIMIT', details: { retryAfterSeconds } } });
      expect(prisma.phoneVerification.create).not.toHaveBeenCalled();
    });

    it('is paused once such codes used their share of the day, while other codes still go', async () => {
      const { service, prisma } = setup({ OTP_PROVIDER: 'dummy', NODE_ENV: 'test', OTP_DAILY_SMS_CAP: 500 });
      counts(prisma, { all: 100 });
      await expect(send(service)).rejects.toMatchObject({ response: { statusCode: 503, code: 'CODE_NOT_SENT' } });
      expect(prisma.phoneVerification.create).not.toHaveBeenCalled();
      await service.sendVerification('u1', PHONE, 'TRIAL');
      expect(prisma.phoneVerification.create.mock.calls[0][0].data).not.toHaveProperty('ip');
    });
  });

  describe('verify', () => {
    const challenge = async (overrides = {}) => {
      const sent = await new DummyOtpProvider('test', '000000').send(PHONE, 'TRIAL');
      return { id: 'pv1', userId: 'u1', phoneE164: PHONE, purpose: 'TRIAL', codeHash: sent.codeHash, providerRef: null, attempts: 0, verifiedAt: null, ...overrides };
    };

    it('accepts the right code and marks the challenge verified', async () => {
      const { service, prisma } = setup();
      prisma.phoneVerification.findFirst.mockResolvedValue(await challenge());
      await expect(service.verifyVerification('u1', PHONE, 'TRIAL', '000000')).resolves.toBe('pv1');
      expect(prisma.phoneVerification.updateMany).toHaveBeenLastCalledWith({ where: { id: 'pv1', verifiedAt: null }, data: { verifiedAt: expect.any(Date) } });
    });

    it('looks the challenge up by user, phone, purpose and expiry only', async () => {
      const { service, prisma } = setup();
      await expect(service.verifyVerification('other-user', PHONE, 'TRIAL', '000000')).rejects.toMatchObject({ message: expect.stringContaining('expired'), response: { code: 'CODE_ENDED' } });
      expect(prisma.phoneVerification.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'other-user', phoneE164: PHONE, purpose: 'TRIAL', expiresAt: { gt: expect.any(Date) } } }));
    });

    it('rejects a wrong code', async () => {
      const { service, prisma } = setup();
      prisma.phoneVerification.findFirst.mockResolvedValue(await challenge());
      await expect(service.verifyVerification('u1', PHONE, 'TRIAL', '123456')).rejects.toMatchObject({ message: expect.stringContaining('not correct'), response: { code: 'CODE_WRONG' } });
      expect(prisma.phoneVerification.update).not.toHaveBeenCalled();
    });

    it(`stops after ${OTP_MAX_ATTEMPTS} attempts, counting before checking`, async () => {
      const { service, prisma } = setup();
      prisma.phoneVerification.findFirst.mockResolvedValue(await challenge({ attempts: OTP_MAX_ATTEMPTS }));
      prisma.phoneVerification.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.verifyVerification('u1', PHONE, 'TRIAL', '000000')).rejects.toMatchObject({ message: expect.stringContaining('Too many attempts'), response: { code: 'CODE_TRIES_USED' } });
      expect(prisma.phoneVerification.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ attempts: { lt: OTP_MAX_ATTEMPTS } }) }));
    });

    it('is idempotent for an already verified challenge', async () => {
      const { service, prisma } = setup();
      prisma.phoneVerification.findFirst.mockResolvedValue(await challenge({ verifiedAt: new Date() }));
      await expect(service.verifyVerification('u1', PHONE, 'TRIAL', 'anything')).resolves.toBe('pv1');
      expect(prisma.phoneVerification.updateMany).not.toHaveBeenCalled();
    });

    it('refuses a used code when it must be used once (two-step codes)', async () => {
      const { service, prisma } = setup();
      prisma.phoneVerification.findFirst.mockResolvedValue(await challenge({ verifiedAt: new Date(), purpose: 'MFA' }));
      await expect(service.verifyVerification('u1', PHONE, 'MFA', '000000', { once: true })).rejects.toMatchObject({ message: expect.stringContaining('already used'), response: { code: 'CODE_ENDED' } });
    });

    it('lets only one of two requests with the same code pass when it must be used once', async () => {
      const { service, prisma } = setup();
      prisma.phoneVerification.findFirst.mockResolvedValue(await challenge({ purpose: 'MFA' }));
      prisma.phoneVerification.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
      await expect(service.verifyVerification('u1', PHONE, 'MFA', '000000', { once: true })).rejects.toMatchObject({ message: expect.stringContaining('already used'), response: { code: 'CODE_ENDED' } });
    });
  });

  describe('codes on WhatsApp', () => {
    it('are offered in test mode and use the test code', async () => {
      const { service, prisma } = setup();
      expect(service.channels()).toEqual({ sms: true, whatsapp: true });
      await service.sendVerification('u1', PHONE, 'MFA', 'whatsapp');
      expect(prisma.phoneVerification.create).toHaveBeenCalledWith({ data: expect.objectContaining({ purpose: 'MFA', provider: 'whatsapp-test' }), select: { id: true } });
      // The wait between codes is per way of sending, locally too.
      expect(prisma.phoneVerification.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ provider: { in: ['whatsapp', 'whatsapp-test'] } }) }));
    });

    it('are not offered when the platform number is not set up', async () => {
      const { service } = setup({ OTP_PROVIDER: 'aws-sms', NODE_ENV: 'test', AWS_SMS_ORIGINATION_IDENTITY: 'x' });
      expect(service.channels().whatsapp).toBe(false);
    });

    it('are sent as the authentication template and checked against a keyed hash', async () => {
      const { service, prisma } = setup({ NODE_ENV: 'test', WHATSAPP_PHONE_NUMBER_ID: '123', WHATSAPP_ACCESS_TOKEN: 't', JWT_SECRET: 's' });
      const bodies: Array<Record<string, any>> = [];
      const fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async (_url, init) => {
        bodies.push(JSON.parse(String((init as RequestInit).body)));
        return new Response(JSON.stringify({ messages: [{ id: 'm1' }] }), { status: 200 });
      });
      try {
        await service.sendVerification('u1', PHONE, 'MFA', 'whatsapp');
        const template = bodies[0].template;
        expect(template.name).toBe('softdigit_login_code');
        expect(bodies[0].to).toBe('919876543210');
        const code: string = template.components[0].parameters[0].text;
        expect(code).toMatch(/^\d{6}$/);
        const saved = { ...prisma.phoneVerification.create.mock.calls[0][0].data, ...prisma.phoneVerification.update.mock.calls[0][0].data };
        expect(saved.provider).toBe('whatsapp');
        expect(saved.codeHash).not.toContain(code);
        prisma.phoneVerification.findFirst.mockResolvedValue({ id: 'pv9', verifiedAt: null, ...saved });
        await expect(service.verifyVerification('u1', PHONE, 'MFA', code === '000000' ? '111111' : '000000', { once: true })).rejects.toThrow('not correct');
        await expect(service.verifyVerification('u1', PHONE, 'MFA', code, { once: true })).resolves.toBe('pv9');
      } finally {
        fetchMock.mockRestore();
      }
    });
  });

  describe('sign-in and add-a-number codes', () => {
    const requester = { deviceId: 'device-1', ip: '10.0.0.1' };
    const start = (service: OtpService, extra = {}) => service.startChallenge({ userId: 'u1', phoneE164: PHONE, purpose: 'SIGN_IN', requester, ...extra });

    it('returns a ticket and stores only its hash, with who asked', async () => {
      const { service, prisma } = setup();
      const { ticket } = await start(service);
      expect(ticket).toMatch(/^[A-Za-z0-9_-]{40,}$/);
      const data = prisma.phoneVerification.create.mock.calls[0][0].data;
      expect(data).toMatchObject({ userId: 'u1', phoneE164: PHONE, purpose: 'SIGN_IN', deviceId: 'device-1', ip: '10.0.0.1' });
      expect(data.ticketHash).toBe(createHash('sha256').update(ticket).digest('hex'));
      expect(JSON.stringify(data)).not.toContain(ticket);
    });

    it('for a number no account uses: sends nothing, stores a placeholder, and keeps the daily cap free', async () => {
      const { service, prisma } = setup({ OTP_PROVIDER: 'dummy', NODE_ENV: 'test', OTP_DAILY_SMS_CAP: 0 });
      const send = jest.spyOn(DummyOtpProvider.prototype, 'send');
      await expect(start(service, { userId: null })).resolves.toHaveProperty('ticket');
      expect(send).not.toHaveBeenCalled();
      expect(prisma.phoneVerification.create.mock.calls[0][0].data).toMatchObject({ userId: null, provider: 'none' });
      expect(prisma.phoneVerification.update).not.toHaveBeenCalled();
      send.mockRestore();
    });

    it('a sign-up code has no account yet but is a real code: sent, and it verifies', async () => {
      const { service, prisma } = setup();
      const send = jest.spyOn(DummyOtpProvider.prototype, 'send');
      await start(service, { userId: null, purpose: 'SIGN_UP' });
      expect(send).toHaveBeenCalled();
      expect(prisma.phoneVerification.create.mock.calls[0][0].data).toMatchObject({ userId: null, purpose: 'SIGN_UP', provider: 'dummy' });
      send.mockRestore();
    });

    it('is counted before it is sent, and taken out again when it was not sent', async () => {
      const { service, prisma } = setup();
      const steps: string[] = [];
      prisma.$executeRaw.mockImplementation(async () => { steps.push('turn'); });
      prisma.phoneVerification.create.mockImplementation(async () => { steps.push('written'); return { id: 'new' }; });
      const send = jest.spyOn(DummyOtpProvider.prototype, 'send').mockImplementationOnce(async () => { steps.push('sent'); return { codeHash: 'x' }; });
      await start(service);
      // The number, the address, the phone and the day.
      expect(steps).toEqual(['turn', 'turn', 'turn', 'turn', 'written', 'sent']);
      expect(prisma.phoneVerification.deleteMany).not.toHaveBeenCalled();
      send.mockRejectedValueOnce(new Error('down')).mockRejectedValueOnce(new Error('down'));
      await expect(start(service)).rejects.toThrow('down');
      await expect(service.sendVerification('u1', PHONE, 'TRIAL')).rejects.toThrow('down');
      expect(prisma.phoneVerification.deleteMany.mock.calls).toEqual([[{ where: { id: 'new' } }], [{ where: { id: 'new' } }]]);
      send.mockRestore();
    });

    it('never cancels another live sign-in code for the same number', async () => {
      const { service, prisma } = setup();
      await start(service);
      expect(prisma.phoneVerification.updateMany).not.toHaveBeenCalled();
    });

    it('a new add-a-number code replaces the account’s earlier one', async () => {
      const { service, prisma } = setup();
      await start(service, { purpose: 'LINK' });
      expect(prisma.phoneVerification.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ userId: 'u1', purpose: 'LINK', consumedAt: null }) }));
    });

    it.each([
      ['device, 10 minutes', 0],
      ['device, day', 1],
      ['network, 10 minutes', 2],
      ['network, day', 3],
    ])('limits whoever asks (%s)', async (_label, index) => {
      const { service, prisma } = setup();
      const limits = [CHALLENGE_LIMITS.device.perTenMinutes, CHALLENGE_LIMITS.device.perDay, CHALLENGE_LIMITS.ip.perTenMinutes, CHALLENGE_LIMITS.ip.perDay];
      prisma.phoneVerification.count.mockImplementation(async () => 0);
      for (let i = 0; i < 4; i++) prisma.phoneVerification.count.mockResolvedValueOnce(i === index ? limits[i] : 0);
      await expect(start(service)).rejects.toThrow('from this phone');
      expect(prisma.phoneVerification.create).not.toHaveBeenCalled();
    });

    describe('for one internet connection, in ten minutes and in a day', () => {
      const HR = { client: 'hr-app' };
      it.each<[string, object, string, number, number]>([
        ['a sign-in in the HR app', HR, 'SIGN_IN', 60, 150],
        ['a sign-in in the business phone app', { client: 'mobile-app' }, 'SIGN_IN', 60, 150],
        ['a sign-in without the name of an app', {}, 'SIGN_IN', 10, 50],
        ['a sign-in that names some other client', { client: 'web' }, 'SIGN_IN', 10, 50],
        ['a sign-up', HR, 'SIGN_UP', 10, 50],
        ['a sign-up in the business phone app', { client: 'mobile-app' }, 'SIGN_UP', 10, 50],
        ['adding a number', HR, 'LINK', 10, 50],
      ])('%s', async (_label, client, purpose, perTenMinutes, perDay) => {
        const answer = async (inTenMinutes: number, inDay: number) => {
          const { service, prisma } = setup();
          for (const count of [0, 0, inTenMinutes, inDay]) prisma.phoneVerification.count.mockResolvedValueOnce(count);
          return start(service, { purpose, requester: { ...requester, ...client } }).then(() => 'sent', (error) => error.getResponse().code);
        };
        expect([await answer(perTenMinutes - 1, perDay - 1), await answer(perTenMinutes, perDay - 1), await answer(perTenMinutes - 1, perDay)]).toEqual(['sent', 'CODE_LIMIT', 'CODE_LIMIT']);
      });

      it('the same in the HR app for a number that no account uses', async () => {
        const { service, prisma } = setup();
        for (const count of [0, 0, 60, 60]) prisma.phoneVerification.count.mockResolvedValueOnce(count);
        await expect(start(service, { userId: null, requester: { ...requester, ...HR } })).rejects.toMatchObject({ response: { code: 'CODE_LIMIT', details: { retryAfterSeconds: 600 } } });
      });

      it('and in the HR app still the limits of one phone and of one number', async () => {
        const inHrApp = { requester: { ...requester, ...HR } };
        const ofPhone = setup();
        ofPhone.prisma.phoneVerification.count.mockResolvedValueOnce(3);
        await expect(start(ofPhone.service, inHrApp)).rejects.toThrow('from this phone');
        const ofNumber = setup();
        ofNumber.prisma.phoneVerification.count.mockImplementation(async (args: { where: { phoneE164?: string } }) => (args.where.phoneE164 ? 5 : 0));
        await expect(start(ofNumber.service, inHrApp)).rejects.toThrow('sent to this number');
      });
    });

    it('caps codes per number, except for a phone the account already trusts', async () => {
      const { service, prisma } = setup();
      prisma.phoneVerification.count.mockImplementation(async (args: { where: { phoneE164?: string } }) => (args.where.phoneE164 ? CHALLENGE_LIMITS.numberPerHour : 0));
      await expect(start(service)).rejects.toThrow('sent to this number');
      await expect(start(service, { trusted: true })).resolves.toHaveProperty('ticket');
    });

    describe('says why, for the apps to choose their own words', () => {
      const why = (code: string, details?: object) => ({ response: { code, ...(details ? { details } : {}) } });

      it('too many codes for one phone: when the oldest one leaves the ten minutes', async () => {
        const { service, prisma } = setup();
        prisma.phoneVerification.count.mockResolvedValueOnce(CHALLENGE_LIMITS.device.perTenMinutes);
        prisma.phoneVerification.findFirst.mockResolvedValue({ sentAt: new Date(Date.now() - 4 * 60_000) });
        const refused = await start(service).catch((error) => error);
        expect(refused.getStatus()).toBe(429);
        expect(refused).toMatchObject(why('CODE_LIMIT'));
        expect(refused.getResponse().details.retryAfterSeconds).toBeGreaterThan(355);
        expect(refused.getResponse().details.retryAfterSeconds).toBeLessThanOrEqual(360);
        // The one that has to leave the window first: the limit counted back from this phone's newest.
        expect(prisma.phoneVerification.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { deviceId: 'device-1', purpose: { in: ['SIGN_IN', 'LINK', 'SIGN_UP'] }, sentAt: { gt: expect.any(Date) } },
            orderBy: { sentAt: 'desc' },
            skip: CHALLENGE_LIMITS.device.perTenMinutes - 1,
          }),
        );
      });

      it.each([
        ['ten minutes', 2, CHALLENGE_LIMITS.ip.perTenMinutes, 600],
        ['a day', 3, CHALLENGE_LIMITS.ip.perDay, 3600],
      ])('too many codes for one network in %s: a fixed time, whenever they were asked for', async (_label, index, limit, seconds) => {
        const { service, prisma } = setup();
        prisma.phoneVerification.findFirst.mockResolvedValue({ sentAt: new Date(Date.now() - 4 * 60_000) });
        for (let i = 0; i < 4; i++) prisma.phoneVerification.count.mockResolvedValueOnce(i === index ? limit : 0);
        await expect(start(service)).rejects.toMatchObject(why('CODE_LIMIT', { retryAfterSeconds: seconds }));
      });

      it('over two limits at once: the longer wait counts', async () => {
        const { service, prisma } = setup();
        prisma.phoneVerification.count.mockResolvedValueOnce(CHALLENGE_LIMITS.device.perTenMinutes).mockResolvedValueOnce(CHALLENGE_LIMITS.device.perDay);
        prisma.phoneVerification.findFirst.mockResolvedValue({ sentAt: new Date(Date.now() - 60_000) });
        const refused = await start(service).catch((error) => error);
        expect(refused.getResponse().details.retryAfterSeconds).toBeGreaterThan(23 * 3600);
      });

      it('too many codes for one number: a fixed hour, whenever they were asked for, for every number', async () => {
        const { service, prisma } = setup();
        prisma.phoneVerification.findFirst.mockResolvedValue({ sentAt: new Date(Date.now() - 50 * 60_000) });
        prisma.phoneVerification.count.mockImplementation(async (args: { where: { phoneE164?: string } }) => (args.where.phoneE164 ? CHALLENGE_LIMITS.numberPerHour : 0));
        await expect(start(service)).rejects.toMatchObject(why('CODE_LIMIT', { retryAfterSeconds: 3600 }));
        await expect(start(service, { userId: null })).rejects.toMatchObject(why('CODE_LIMIT', { retryAfterSeconds: 3600 }));
      });

      it('no code can be sent now', async () => {
        const capped = setup({ OTP_PROVIDER: 'dummy', NODE_ENV: 'test', OTP_DAILY_SMS_CAP: 0 });
        await expect(start(capped.service)).rejects.toMatchObject(why('CODE_NOT_SENT'));
        const off = setup({ OTP_PROVIDER: 'dummy', NODE_ENV: 'test', OTP_SMS_DISABLED: 'true' });
        await expect(start(off.service)).rejects.toMatchObject(why('CODE_NOT_SENT'));
      });
    });

    it('pauses every code once the daily cap is reached, and on the kill switch', async () => {
      const capped = setup({ OTP_PROVIDER: 'dummy', NODE_ENV: 'test', OTP_DAILY_SMS_CAP: 0 });
      await expect(start(capped.service)).rejects.toThrow('paused');
      await expect(capped.service.sendVerification('u1', PHONE, 'TRIAL')).rejects.toThrow('paused');
      const off = setup({ OTP_PROVIDER: 'dummy', NODE_ENV: 'test', OTP_SMS_DISABLED: 'true' });
      expect(off.service.available()).toBe(false);
      await expect(start(off.service)).rejects.toThrow('not available');
    });

    describe('verify', () => {
      const live = async (overrides = {}) => {
        const sent = await new DummyOtpProvider('test', '000000').send(PHONE, 'SIGN_IN');
        return { id: 'pv2', userId: 'u1' as string | null, phoneE164: PHONE, purpose: 'SIGN_IN', provider: 'dummy', codeHash: sent.codeHash as string | null, providerRef: null, attempts: 0,
          verifiedAt: null, consumedAt: null, expiresAt: new Date(Date.now() + 60_000), ...overrides };
      };

      it('accepts the right code once and consumes it', async () => {
        const { service, prisma } = setup();
        prisma.phoneVerification.findUnique.mockResolvedValue(await live());
        await expect(service.verifyChallenge('ticket-1', 'SIGN_IN', '000000')).resolves.toEqual({ id: 'pv2', userId: 'u1', phoneE164: PHONE });
        expect(prisma.phoneVerification.findUnique).toHaveBeenCalledWith({ where: { ticketHash: createHash('sha256').update('ticket-1').digest('hex') } });
        expect(prisma.phoneVerification.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: expect.objectContaining({ id: 'pv2', consumedAt: null }), data: expect.objectContaining({ consumedAt: expect.any(Date) }) }));
      });

      it.each([
        ['already used', { consumedAt: new Date() }],
        ['expired', { expiresAt: new Date(Date.now() - 1) }],
        ['for another purpose', { purpose: 'LINK' }],
      ])('refuses a code that is %s', async (_label, overrides) => {
        const { service, prisma } = setup();
        prisma.phoneVerification.findUnique.mockResolvedValue(await live(overrides));
        await expect(service.verifyChallenge('ticket-1', 'SIGN_IN', '000000')).rejects.toThrow('expired');
      });

      it('treats another account’s ticket as unknown, without counting a try', async () => {
        const { service, prisma } = setup();
        prisma.phoneVerification.findUnique.mockResolvedValue(await live());
        await expect(service.verifyChallenge('ticket-1', 'SIGN_IN', '000000', 'someone-else')).rejects.toThrow('expired');
        expect(prisma.phoneVerification.updateMany).not.toHaveBeenCalled();
        await expect(service.verifyChallenge('ticket-1', 'SIGN_IN', '000000', 'u1')).resolves.toHaveProperty('userId', 'u1');
      });

      it('a placeholder never verifies, even with the test code, and answers like a wrong code', async () => {
        const { service, prisma } = setup();
        prisma.phoneVerification.findUnique.mockResolvedValue(await live({ userId: null, provider: 'none', codeHash: null }));
        await expect(service.verifyChallenge('ticket-1', 'SIGN_IN', '000000')).rejects.toThrow('That code is not correct.');
      });

      it('a sign-up code verifies without an account, and returns no user', async () => {
        const { service, prisma } = setup();
        prisma.phoneVerification.findUnique.mockResolvedValue(await live({ userId: null, purpose: 'SIGN_UP' }));
        await expect(service.verifyChallenge('ticket-1', 'SIGN_UP', '000000')).resolves.toEqual({ id: 'pv2', userId: null, phoneE164: PHONE });
      });

      it('refuses an unknown ticket and a wrong code', async () => {
        const { service, prisma } = setup();
        await expect(service.verifyChallenge('nope', 'SIGN_IN', '000000')).rejects.toThrow('expired');
        prisma.phoneVerification.findUnique.mockResolvedValue(await live());
        await expect(service.verifyChallenge('ticket-1', 'SIGN_IN', '123456')).rejects.toThrow('not correct');
      });

      it('says whether the code is wrong, has ended, or has no tries left', async () => {
        const { service, prisma } = setup();
        const verify = (code: string) => service.verifyChallenge('ticket-1', 'SIGN_IN', code);
        await expect(verify('000000')).rejects.toMatchObject({ response: { statusCode: 400, code: 'CODE_ENDED' } });
        prisma.phoneVerification.findUnique.mockResolvedValue(await live());
        await expect(verify('123456')).rejects.toMatchObject({ response: { statusCode: 400, code: 'CODE_WRONG' } });
        // The last try is used up by this one, so the person needs a new code, not another try.
        prisma.phoneVerification.findUnique.mockResolvedValue(await live({ attempts: OTP_MAX_ATTEMPTS - 1 }));
        await expect(verify('123456')).rejects.toMatchObject({ message: 'That code is not correct. Request a new code.', response: { statusCode: 400, code: 'CODE_TRIES_USED' } });
        prisma.phoneVerification.updateMany.mockResolvedValue({ count: 0 });
        await expect(verify('123456')).rejects.toMatchObject({ response: { statusCode: 400, code: 'CODE_TRIES_USED' } });
      });

      it('gives a number no account uses the same reasons', async () => {
        const { service, prisma } = setup();
        const placeholder = { userId: null, provider: 'none', codeHash: null };
        prisma.phoneVerification.findUnique.mockResolvedValue(await live(placeholder));
        await expect(service.verifyChallenge('ticket-1', 'SIGN_IN', '000000')).rejects.toMatchObject({ response: { code: 'CODE_WRONG' } });
        prisma.phoneVerification.findUnique.mockResolvedValue(await live({ ...placeholder, attempts: OTP_MAX_ATTEMPTS - 1 }));
        await expect(service.verifyChallenge('ticket-1', 'SIGN_IN', '000000')).rejects.toMatchObject({ response: { code: 'CODE_TRIES_USED' } });
      });

      it('loses the race to a parallel use of the same code', async () => {
        const { service, prisma } = setup();
        prisma.phoneVerification.findUnique.mockResolvedValue(await live());
        prisma.phoneVerification.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
        await expect(service.verifyChallenge('ticket-1', 'SIGN_IN', '000000')).rejects.toThrow('expired');
      });

      it(`stops after ${OTP_MAX_ATTEMPTS} attempts`, async () => {
        const { service, prisma } = setup();
        prisma.phoneVerification.findUnique.mockResolvedValue(await live({ attempts: OTP_MAX_ATTEMPTS }));
        prisma.phoneVerification.updateMany.mockResolvedValue({ count: 0 });
        await expect(service.verifyChallenge('ticket-1', 'SIGN_IN', '000000')).rejects.toThrow('Too many attempts');
      });
    });
  });
});
