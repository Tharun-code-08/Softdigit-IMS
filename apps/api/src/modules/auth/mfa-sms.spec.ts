import { BadRequestException, ConflictException, HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { createHash } from 'crypto';
import { MfaService } from './mfa.service';

jest.mock('bcrypt');

/** Two-step by mobile code: setup in the security step or Settings, sign-in codes, and switching. */

const PHONE = '+919876543210';
const OTHER = '+919812345678';
const phoneHash = (p: string) => createHash('sha256').update(`mfa-phone:${p}`).digest('hex');
const tokenHash = (t: string) => createHash('sha256').update(t).digest('hex');

function makeConfig(): ConfigService {
  const values: Record<string, unknown> = { BCRYPT_ROUNDS: 10, MFA_BACKUP_CODE_COUNT: 4, MFA_LOGIN_MAX_ATTEMPTS: 5, JWT_SECRET: 'j'.repeat(40), REFRESH_SECRET: 'r'.repeat(40) };
  return { get: jest.fn((k: string, d?: unknown) => values[k] ?? d) } as unknown as ConfigService;
}

type User = { id: string; email: string; isActive: boolean; mfaEnabled: boolean; mfaMethod: 'TOTP' | 'SMS' | null; mfaEnrolledAt: Date | null; mfaSecretEncrypted: string | null; phoneE164: string | null; phoneVerifiedAt: Date | null; lastLoginAt?: Date | null };

function setup(user: Partial<User> = {}) {
  const me: User = { id: 'u1', email: 'owner@example.com', isActive: true, mfaEnabled: false, mfaMethod: null, mfaEnrolledAt: null, mfaSecretEncrypted: null, phoneE164: null, phoneVerifiedAt: null, ...user };
  const tx = {
    user: { update: jest.fn(), findUniqueOrThrow: jest.fn().mockResolvedValue({ onboardingStage: 'SECURITY', securityReturnStage: 'SETUP' }) },
    authChallenge: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    userBackupCode: { deleteMany: jest.fn(), createMany: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    trustedMfaDevice: { updateMany: jest.fn() },
  };
  const challenges: Array<Record<string, unknown>> = [];
  const prisma = {
    user: {
      findUnique: jest.fn(async () => me),
      findFirst: jest.fn().mockResolvedValue(null),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ role: { name: 'SALES' } }),
    },
    authChallenge: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      aggregate: jest.fn().mockResolvedValue({ _sum: { attemptCount: 0 } }),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `c${challenges.length + 1}`, attemptCount: 0, consumedAt: null, codeHash: null, totpSecretEncrypted: null, ...data };
        challenges.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => Object.assign(challenges.find((c) => c.id === where.id)!, data)),
      findFirst: jest.fn(async ({ where }: { where: { tokenHash: string; purpose: string } }) => {
        const row = challenges.find((c) => c.tokenHash === where.tokenHash && c.purpose === where.purpose);
        return row ? { ...row, user: me } : null;
      }),
    },
    userBackupCode: { findMany: jest.fn().mockResolvedValue([]), count: jest.fn().mockResolvedValue(3) },
    trustedMfaDevice: { create: jest.fn(), updateMany: jest.fn() },
    $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const otp = {
    channels: jest.fn(() => ({ sms: true, whatsapp: true })),
    testCode: jest.fn(() => null),
    sendVerification: jest.fn(async () => ({ expiresAt: new Date(Date.now() + 600_000) })),
    verifyVerification: jest.fn(async (_u: string, _p: string, _purpose: string, code: string) => {
      if (code !== '123456') throw new BadRequestException('That code is not correct.');
      return 'pv1';
    }),
  };
  const auth = {
    lockAccountForMfa: jest.fn().mockResolvedValue(new Date()),
    issueSessionForUser: jest.fn().mockResolvedValue({ accessToken: 'a', refreshCookieValue: 'r', user: { id: 'u1' } }),
  };
  const svc = new MfaService(prisma as never, makeConfig(), auth as never, undefined, otp as never);
  return { svc, prisma, tx, otp, auth, me, challenges };
}

describe('Two-step by mobile code', () => {
  beforeEach(() => {
    (bcrypt.hash as jest.Mock).mockImplementation(async (v: string) => `hash:${v}`);
  });

  describe('setup', () => {
    it('sends a code to the number and binds the setup to it', async () => {
      const { svc, otp, challenges } = setup();
      const res = await svc.startPhoneEnrollment('u1', { phone: '98765 43210' });
      expect(otp.sendVerification).toHaveBeenCalledWith('u1', PHONE, 'MFA', 'sms');
      expect(res.phone).toBe('+91••••••3210');
      expect(challenges[0]).toMatchObject({ purpose: 'SIGNUP_MFA_ENROLL', codeHash: phoneHash(PHONE) });
    });

    it('uses the account’s own number when none is typed', async () => {
      const { svc, otp } = setup({ phoneE164: PHONE, phoneVerifiedAt: new Date() });
      await svc.startPhoneEnrollment('u1', {});
      expect(otp.sendVerification).toHaveBeenCalledWith('u1', PHONE, 'MFA', 'sms');
    });

    it('sends on WhatsApp when there is no text-message service', async () => {
      const { svc, otp } = setup();
      otp.channels.mockReturnValue({ sms: false, whatsapp: true });
      const res = await svc.startPhoneEnrollment('u1', { phone: PHONE });
      expect(otp.sendVerification).toHaveBeenCalledWith('u1', PHONE, 'MFA', 'whatsapp');
      expect(res.channel).toBe('whatsapp');
    });

    it('refuses a bad number and a number another account has', async () => {
      const { svc, prisma } = setup();
      await expect(svc.startPhoneEnrollment('u1', { phone: '12345' })).rejects.toThrow('valid mobile number');
      prisma.user.findFirst.mockResolvedValue({ id: 'u2' });
      await expect(svc.startPhoneEnrollment('u1', { phone: PHONE })).rejects.toBeInstanceOf(ConflictException);
    });

    it('turns two-step on with the code, saves the number and makes backup codes', async () => {
      const { svc, tx } = setup();
      const { token } = await svc.startPhoneEnrollment('u1', { phone: PHONE });
      const res = await svc.verifyPhoneEnrollment('u1', { token, phone: PHONE, code: '123456' });
      expect(res).toMatchObject({ enabled: true, method: 'sms', phone: '+91••••••3210' });
      expect(res.backupCodes).toHaveLength(4);
      expect(tx.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: expect.objectContaining({ mfaEnabled: true, mfaMethod: 'SMS', phoneE164: PHONE, phoneVerifiedAt: expect.any(Date), mfaSecretEncrypted: null, onboardingStage: 'SETUP' }) });
    });

    it('refuses a wrong code and a different number than the one the code went to', async () => {
      const { svc, tx } = setup();
      const { token } = await svc.startPhoneEnrollment('u1', { phone: PHONE });
      await expect(svc.verifyPhoneEnrollment('u1', { token, phone: PHONE, code: '000000' })).rejects.toThrow('not correct');
      await expect(svc.verifyPhoneEnrollment('u1', { token, phone: OTHER, code: '123456' })).rejects.toThrow('expired');
      expect(tx.user.update).not.toHaveBeenCalled();
    });

    it('switching from the authenticator app needs a current app code and keeps the backup codes', async () => {
      const { svc, tx } = setup({ mfaEnabled: true, mfaMethod: 'TOTP', mfaSecretEncrypted: 'bad.secret.blob' });
      await expect(svc.startPhoneEnrollment('u1', { phone: PHONE })).rejects.toThrow('authenticator app');
      // An undecryptable stored secret can never pass as a current code.
      await expect(svc.startPhoneEnrollment('u1', { phone: PHONE, currentCode: '123456' })).rejects.toThrow();
      expect(tx.userBackupCode.createMany).not.toHaveBeenCalled();
    });

    it('moving to a new number needs the code sent to the current number', async () => {
      const { svc, otp, tx } = setup({ mfaEnabled: true, mfaMethod: 'SMS', phoneE164: OTHER });
      await expect(svc.startPhoneEnrollment('u1', { phone: PHONE })).rejects.toThrow('code we sent');
      const { token } = await svc.startPhoneEnrollment('u1', { phone: PHONE, currentCode: '123456' });
      expect(otp.verifyVerification).toHaveBeenCalledWith('u1', OTHER, 'MFA', '123456', { once: true });
      const res = await svc.verifyPhoneEnrollment('u1', { token, phone: PHONE, code: '123456' });
      expect(res.backupCodes).toBeNull();
      expect(tx.userBackupCode.createMany).not.toHaveBeenCalled();
    });
  });

  describe('sign-in', () => {
    it('sends the code straight away and says where it went', async () => {
      const { svc, otp } = setup({ mfaEnabled: true, mfaMethod: 'SMS', phoneE164: PHONE });
      const res = await svc.createLoginChallenge('u1', 'owner@example.com');
      expect(otp.sendVerification).toHaveBeenCalledWith('u1', PHONE, 'MFA', 'sms');
      expect(res).toMatchObject({ method: 'sms', codeSent: true, channel: 'sms', phone: '+91••••••3210', availableMethods: ['sms', 'whatsapp', 'backup_code'] });
    });

    it('still opens the code step when sending fails, with the reason', async () => {
      const { svc, otp } = setup({ mfaEnabled: true, mfaMethod: 'SMS', phoneE164: PHONE });
      otp.sendVerification.mockRejectedValueOnce(new HttpException('Please wait 40 seconds before requesting another code.', 429));
      const res = await svc.createLoginChallenge('u1', 'owner@example.com');
      expect(res).toMatchObject({ codeSent: false, sendError: 'Please wait 40 seconds before requesting another code.' });
    });

    it('keeps authenticator accounts on the app', async () => {
      const { svc, otp } = setup({ mfaEnabled: true, mfaMethod: 'TOTP', mfaSecretEncrypted: 'x' });
      const res = await svc.createLoginChallenge('u1', 'owner@example.com');
      expect(res).toMatchObject({ method: 'totp', availableMethods: ['totp', 'backup_code'] });
      expect(otp.sendVerification).not.toHaveBeenCalled();
      await expect(svc.sendLoginCode(res.challengeToken, 'whatsapp')).rejects.toThrow('authenticator app');
    });

    it('resends on WhatsApp on request', async () => {
      const { svc, otp } = setup({ mfaEnabled: true, mfaMethod: 'SMS', phoneE164: PHONE });
      const { challengeToken } = await svc.createLoginChallenge('u1', 'owner@example.com');
      const res = await svc.sendLoginCode(challengeToken, 'whatsapp');
      expect(otp.sendVerification).toHaveBeenLastCalledWith('u1', PHONE, 'MFA', 'whatsapp');
      expect(res.channel).toBe('whatsapp');
    });

    it('signs in with the right code, checked once', async () => {
      const { svc, otp, auth } = setup({ mfaEnabled: true, mfaMethod: 'SMS', phoneE164: PHONE });
      const { challengeToken } = await svc.createLoginChallenge('u1', 'owner@example.com');
      await svc.verifyLogin({ challengeToken, code: '123456' });
      expect(otp.verifyVerification).toHaveBeenCalledWith('u1', PHONE, 'MFA', '123456', { once: true });
      expect(auth.issueSessionForUser).toHaveBeenCalledWith('u1', {});
    });

    it('counts a wrong code towards the lock', async () => {
      const { svc, auth, challenges } = setup({ mfaEnabled: true, mfaMethod: 'SMS', phoneE164: PHONE });
      const { challengeToken } = await svc.createLoginChallenge('u1', 'owner@example.com');
      expect(challenges[0].tokenHash).toBe(tokenHash(challengeToken));
      await expect(svc.verifyLogin({ challengeToken, code: '000000' })).rejects.toThrow(/not correct\. \d tries left/);
      expect(auth.issueSessionForUser).not.toHaveBeenCalled();
    });
  });

  describe('settings', () => {
    it('backup codes and turning off need the code sent to the number', async () => {
      const { svc, otp } = setup({ mfaEnabled: true, mfaMethod: 'SMS', phoneE164: PHONE });
      await svc.sendSettingsCode('u1');
      expect(otp.sendVerification).toHaveBeenCalledWith('u1', PHONE, 'MFA', 'sms');
      await expect(svc.regenerateBackupCodes('u1', { code: '000000' })).rejects.toThrow('not correct');
      await expect(svc.regenerateBackupCodes('u1', { code: '123456' })).resolves.toMatchObject({ backupCodes: expect.any(Array) });
      await expect(svc.disableAccountMfa('u1', { code: '123456' })).resolves.toMatchObject({ enabled: false });
    });

    it('status says mobile codes and the masked number', async () => {
      const { svc } = setup({ mfaEnabled: true, mfaMethod: 'SMS', phoneE164: PHONE, mfaEnrolledAt: new Date() });
      await expect(svc.getStatus('u1')).resolves.toMatchObject({ enabled: true, method: 'sms', phone: '+91••••••3210', channels: { sms: true, whatsapp: true } });
    });

    it('switching to the app from mobile codes needs the mobile code first', async () => {
      const { svc } = setup({ mfaEnabled: true, mfaMethod: 'SMS', phoneE164: PHONE });
      await expect(svc.startAccountEnrollment('u1', {})).rejects.toThrow('code we sent');
      await expect(svc.startAccountEnrollment('u1', {}, '123456')).resolves.toMatchObject({ challengeToken: expect.any(String) });
    });
  });
});
