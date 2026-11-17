import { ConfigService } from '@nestjs/config';
import { DummyOtpProvider } from './dummy-otp.provider';
import { OTP_MAX_ATTEMPTS, OtpService } from './otp.service';
import { otpProviderProblem } from '../../config/env.validation';

const PHONE = '+919876543210';

function setup(config: Record<string, unknown> = { OTP_PROVIDER: 'dummy', NODE_ENV: 'test' }) {
  const prisma = {
    phoneVerification: {
      findFirst: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      create: jest.fn(),
      update: jest.fn(),
    },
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
    expect(prisma.phoneVerification.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: 'u1', phoneE164: PHONE, purpose: 'TRIAL', provider: 'dummy', codeHash: expect.any(String), expiresAt: expect.any(Date) }) });
  });

  it('enforces the resend cooldown', async () => {
    const { service, prisma } = setup();
    prisma.phoneVerification.findFirst.mockResolvedValue({ sentAt: new Date(Date.now() - 10_000) });
    await expect(service.sendVerification('u1', PHONE, 'TRIAL')).rejects.toThrow(/wait \d+ seconds/);
    expect(prisma.phoneVerification.create).not.toHaveBeenCalled();
  });

  it.each([[5, 0], [0, 5]])('caps codes per hour (user %i, phone %i)', async (byUser, byPhone) => {
    const { service, prisma } = setup();
    prisma.phoneVerification.count.mockResolvedValueOnce(byUser).mockResolvedValueOnce(byPhone);
    await expect(service.sendVerification('u1', PHONE, 'TRIAL')).rejects.toThrow('Too many codes');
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
      expect(prisma.phoneVerification.update).toHaveBeenCalledWith({ where: { id: 'pv1' }, data: { verifiedAt: expect.any(Date) } });
    });

    it('looks the challenge up by user, phone, purpose and expiry only', async () => {
      const { service, prisma } = setup();
      await expect(service.verifyVerification('other-user', PHONE, 'TRIAL', '000000')).rejects.toThrow('expired');
      expect(prisma.phoneVerification.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'other-user', phoneE164: PHONE, purpose: 'TRIAL', expiresAt: { gt: expect.any(Date) } } }));
    });

    it('rejects a wrong code', async () => {
      const { service, prisma } = setup();
      prisma.phoneVerification.findFirst.mockResolvedValue(await challenge());
      await expect(service.verifyVerification('u1', PHONE, 'TRIAL', '123456')).rejects.toThrow('not correct');
      expect(prisma.phoneVerification.update).not.toHaveBeenCalled();
    });

    it(`stops after ${OTP_MAX_ATTEMPTS} attempts, counting before checking`, async () => {
      const { service, prisma } = setup();
      prisma.phoneVerification.findFirst.mockResolvedValue(await challenge({ attempts: OTP_MAX_ATTEMPTS }));
      prisma.phoneVerification.updateMany.mockResolvedValue({ count: 0 });
      await expect(service.verifyVerification('u1', PHONE, 'TRIAL', '000000')).rejects.toThrow('Too many attempts');
      expect(prisma.phoneVerification.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ attempts: { lt: OTP_MAX_ATTEMPTS } }) }));
    });

    it('is idempotent for an already verified challenge', async () => {
      const { service, prisma } = setup();
      prisma.phoneVerification.findFirst.mockResolvedValue(await challenge({ verifiedAt: new Date() }));
      await expect(service.verifyVerification('u1', PHONE, 'TRIAL', 'anything')).resolves.toBe('pv1');
      expect(prisma.phoneVerification.updateMany).not.toHaveBeenCalled();
    });
  });
});
