import { BadRequestException, ConflictException, HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { createHash } from 'crypto';
import { generateSecret, generateSync } from 'otplib';
import { refusal } from '../../common/auth/sign-in-refusals';
import { MfaService } from './mfa.service';
import { PhoneShareService } from './phone-share.service';
import { MAX_WRONG_CODES } from './wrong-codes';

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

type TriesRow = { id: string; tokenHash: string; attemptCount: number; expiresAt: Date; consumedAt: Date | null };

function setup(user: Partial<User> = {}) {
  const me: User = { id: 'u1', email: 'owner@example.com', isActive: true, mfaEnabled: false, mfaMethod: null, mfaEnrolledAt: null, mfaSecretEncrypted: null, phoneE164: null, phoneVerifiedAt: null, ...user };
  // The row that counts the wrong codes typed as proof for a change. Everything else in the transactions is only written.
  const tries: TriesRow[] = [];
  const openTries = (where: { tokenHash?: string }) => tries.filter((row) => row.tokenHash === where.tokenHash && row.consumedAt === null);
  const tx = {
    $executeRaw: jest.fn(),
    user: { update: jest.fn(), findUniqueOrThrow: jest.fn().mockResolvedValue({ onboardingStage: 'SECURITY', securityReturnStage: 'SETUP' }) },
    authChallenge: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirst: jest.fn(async ({ where }: { where: { tokenHash: string; expiresAt: { gt: Date } } }) => {
        const row = openTries(where).find(({ expiresAt }) => expiresAt > where.expiresAt.gt);
        return row ? { ...row } : null;
      }),
      update: jest.fn(async ({ where }: { where: { id: string } }) => {
        for (const row of tries) if (row.id === where.id) row.attemptCount += 1;
      }),
      create: jest.fn(async ({ data }: { data: Omit<TriesRow, 'id'> }) => void tries.push({ id: `t${tries.length + 1}`, ...data })),
    },
    userBackupCode: { deleteMany: jest.fn(), createMany: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    trustedMfaDevice: { updateMany: jest.fn() },
    phoneShareRequest: { deleteMany: jest.fn(), create: jest.fn().mockResolvedValue({ id: 'ps1' }) },
  };
  const challenges: Array<Record<string, unknown>> = [];
  const prisma = {
    user: {
      findUnique: jest.fn(async () => me),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ role: { name: 'SALES' } }),
    },
    authChallenge: {
      updateMany: jest.fn(async ({ where, data }: { where: { tokenHash?: string }; data: { consumedAt?: Date; attemptCount?: { decrement?: number } } }) => {
        for (const row of openTries(where)) {
          row.attemptCount -= data.attemptCount?.decrement ?? 0;
          row.consumedAt = data.consumedAt ?? null;
        }
        return { count: 1 };
      }),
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
    phoneShareRequest: { findUnique: jest.fn().mockResolvedValue(null) },
    $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const otp = {
    channels: jest.fn(() => ({ sms: true, whatsapp: true })),
    testCode: jest.fn(() => null),
    sendVerification: jest.fn(async () => ({ expiresAt: new Date(Date.now() + 600_000) })),
    verifyVerification: jest.fn(async (_u: string, _p: string, _purpose: string, code: string) => {
      if (code !== '123456') throw new BadRequestException(refusal(400, 'CODE_WRONG', 'That code is not correct.'));
      return 'pv1';
    }),
  };
  const auth = {
    lockAccountForMfa: jest.fn().mockResolvedValue(new Date()),
    issueSessionForUser: jest.fn().mockResolvedValue({ accessToken: 'a', refreshCookieValue: 'r', user: { id: 'u1' } }),
  };
  const svc = new MfaService(prisma as never, makeConfig(), auth as never, undefined, otp as never, new PhoneShareService(prisma as never));
  return { svc, prisma, tx, otp, auth, me, challenges, tries };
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
      prisma.user.findMany.mockResolvedValue([{ id: 'u2', phoneShared: false }]);
      await expect(svc.startPhoneEnrollment('u1', { phone: PHONE })).rejects.toBeInstanceOf(ConflictException);
    });

    it('saves an approved second account on a number as shared', async () => {
      const { svc, prisma, tx } = setup();
      prisma.user.findMany.mockResolvedValue([{ id: 'u2', phoneShared: false }]);
      prisma.phoneShareRequest.findUnique.mockResolvedValue({ status: 'APPROVED' });
      const { token } = await svc.startPhoneEnrollment('u1', { phone: PHONE });
      await svc.verifyPhoneEnrollment('u1', { token, phone: PHONE, code: '123456' });
      expect(tx.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: expect.objectContaining({ phoneE164: PHONE, phoneShared: true }) });
    });

    it('turns two-step on with the code, saves the number and makes backup codes', async () => {
      const { svc, tx } = setup();
      const { token } = await svc.startPhoneEnrollment('u1', { phone: PHONE });
      const res = await svc.verifyPhoneEnrollment('u1', { token, phone: PHONE, code: '123456' });
      expect(res).toMatchObject({ enabled: true, method: 'sms', phone: '+91••••••3210' });
      expect(res.backupCodes).toHaveLength(4);
      expect(tx.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: expect.objectContaining({ mfaEnabled: true, mfaMethod: 'SMS', phoneE164: PHONE, phoneVerifiedAt: expect.any(Date), onboardingStage: 'SETUP' }) });
      // Turning mobile codes on never touches an authenticator secret.
      expect(tx.user.update.mock.calls[0][0].data).not.toHaveProperty('mfaSecretEncrypted');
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
      expect(res.availableMethods).not.toContain('totp');
    });

    it('still opens the code step when sending fails, with the reason', async () => {
      const { svc, otp } = setup({ mfaEnabled: true, mfaMethod: 'SMS', phoneE164: PHONE });
      otp.sendVerification.mockRejectedValueOnce(new HttpException('Please wait 40 seconds before requesting another code.', 429));
      const res = await svc.createLoginChallenge('u1', 'owner@example.com');
      expect(res).toMatchObject({ codeSent: false, sendError: 'Please wait 40 seconds before requesting another code.' });
      expect(res).not.toHaveProperty('sendRetryAfterSeconds');
    });

    it('says how long to wait when only the wait between codes was in the way', async () => {
      const { svc, otp } = setup({ mfaEnabled: true, mfaMethod: 'SMS', phoneE164: PHONE });
      otp.sendVerification.mockRejectedValueOnce(new HttpException(refusal(429, 'CODE_LIMIT', 'Please wait 40 seconds before requesting another code.', { retryAfterSeconds: 40 }), 429));
      const res = await svc.createLoginChallenge('u1', 'owner@example.com');
      expect(res).toMatchObject({ codeSent: false, sendError: 'Please wait 40 seconds before requesting another code.', sendRetryAfterSeconds: 40 });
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
      expect(auth.issueSessionForUser).toHaveBeenCalledWith('u1', { secondStep: 'phone' });
    });

    describe('says why, for the apps to choose their own words', () => {
      const signIn = async (user: Partial<User> = {}) => {
        const made = setup({ mfaEnabled: true, mfaMethod: 'SMS', phoneE164: PHONE, ...user });
        const { challengeToken } = await made.svc.createLoginChallenge('u1', 'owner@example.com');
        return { ...made, verify: (code: string, token = challengeToken) => made.svc.verifyLogin({ challengeToken: token, code }) };
      };

      it.each([
        ['CODE_WRONG', 'That code is not correct.'],
        ['CODE_ENDED', 'This code has expired. Request a new one.'],
        ['CODE_TRIES_USED', 'Too many attempts. Request a new code.'],
      ] as const)('a mobile code: %s, with the tries left in the words', async (code, words) => {
        const { verify, otp } = await signIn();
        otp.verifyVerification.mockRejectedValueOnce(new BadRequestException(refusal(400, code, words)));
        await expect(verify('111111')).rejects.toMatchObject({ message: expect.stringMatching(new RegExp(`^${words}.*left before`)), response: { statusCode: 400, code } });
      });

      it('a wrong code from the authenticator app', async () => {
        const { verify, me, svc } = await signIn({ mfaMethod: 'TOTP' });
        me.mfaSecretEncrypted = (svc as unknown as { encryptSecret(v: string): string }).encryptSecret(generateSecret());
        await expect(verify('000000')).rejects.toMatchObject({ response: { statusCode: 400, code: 'CODE_WRONG' } });
      });

      it('locked after too many, and for how long', async () => {
        const { verify, prisma, auth } = await signIn();
        prisma.authChallenge.aggregate.mockResolvedValue({ _sum: { attemptCount: 5 } });
        auth.lockAccountForMfa.mockResolvedValue(new Date(Date.now() + 15 * 60_000));
        const refused = await verify('111111').catch((error) => error);
        expect(refused).toMatchObject({ message: expect.stringContaining('temporarily locked'), response: { statusCode: 400, code: 'LOGIN_LOCKED' } });
        expect(refused.getResponse().details.retryAfterSeconds).toBeGreaterThan(890);
        // A guess at the same moment, after the last try was taken.
        prisma.authChallenge.updateMany.mockResolvedValueOnce({ count: 0 });
        await expect(verify('111111')).rejects.toMatchObject({ response: { code: 'LOGIN_LOCKED' } });
      });

      it('a sign-in that has ended, or was finished in the same moment', async () => {
        const { verify, tx } = await signIn();
        await expect(verify('123456', 'another')).rejects.toMatchObject({ response: { statusCode: 400, code: 'TWO_STEP_ENDED' } });
        tx.authChallenge.updateMany.mockResolvedValueOnce({ count: 0 });
        await expect(verify('123456')).rejects.toMatchObject({ response: { statusCode: 400, code: 'TWO_STEP_ENDED' } });
      });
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


/**
 * A person can have both ways on at once: codes to the mobile (the main way) and an authenticator
 * app ("Use another method"). One shared cap of tries applies to both.
 */
describe('Two ways at once: mobile code (main) and the authenticator app', () => {
  const encrypt = (svc: MfaService, secret: string) => (svc as unknown as { encryptSecret: (v: string) => string }).encryptSecret(secret);

  /** Both ways on; `appCode()` is a current code from the app. */
  function both(over: Partial<User> = {}) {
    const ctx = setup({ mfaEnabled: true, mfaMethod: 'SMS', phoneE164: PHONE, mfaEnrolledAt: new Date(), ...over });
    const secret = generateSecret();
    ctx.me.mfaSecretEncrypted = encrypt(ctx.svc, secret);
    return { ...ctx, secret, appCode: () => generateSync({ secret }) };
  }

  /** Only the app is on (the way before mobile codes became the main one). */
  function appOnly() {
    const ctx = setup({ mfaEnabled: true, mfaMethod: 'TOTP', mfaEnrolledAt: new Date() });
    const secret = generateSecret();
    ctx.me.mfaSecretEncrypted = encrypt(ctx.svc, secret);
    return { ...ctx, secret, appCode: () => generateSync({ secret }) };
  }

  describe('status', () => {
    it('says which of the two ways are on, and which is the main one', async () => {
      await expect(both().svc.getStatus('u1')).resolves.toMatchObject({ method: 'sms', mobile: true, app: true });
      await expect(appOnly().svc.getStatus('u1')).resolves.toMatchObject({ method: 'totp', mobile: false, app: true });
      await expect(setup({ mfaEnabled: true, mfaMethod: 'SMS', phoneE164: PHONE }).svc.getStatus('u1')).resolves.toMatchObject({ method: 'sms', mobile: true, app: false });
      await expect(setup().svc.getStatus('u1')).resolves.toMatchObject({ enabled: false, method: null, mobile: false, app: false });
    });
  });

  describe('adding the app next to mobile codes', () => {
    it('keeps mobile codes as the main way and the backup codes already saved', async () => {
      const { svc, tx } = setup({ mfaEnabled: true, mfaMethod: 'SMS', phoneE164: PHONE, mfaEnrolledAt: new Date('2026-12-01') });
      const start = await svc.startAccountEnrollment('u1', {}, '123456');
      const res = await svc.verifyAccountEnrollment('u1', { token: start.challengeToken, code: generateSync({ secret: start.manualCode }) });
      expect(res).toMatchObject({ enabled: true, method: 'totp', primary: 'sms', backupCodes: null });
      // Only the secret is stored: the main way, the enrolment date and the backup codes stay.
      expect(tx.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { mfaSecretEncrypted: expect.any(String) } });
      expect(tx.userBackupCode.createMany).not.toHaveBeenCalled();
      expect(tx.userBackupCode.deleteMany).not.toHaveBeenCalled();
    });

    it('refuses a second app while one is on', async () => {
      const { svc } = both();
      await expect(svc.startAccountEnrollment('u1', {}, '123456')).rejects.toThrow('already enabled');
    });

    it('a wrong app code adds nothing', async () => {
      const { svc, tx } = setup({ mfaEnabled: true, mfaMethod: 'SMS', phoneE164: PHONE });
      const start = await svc.startAccountEnrollment('u1', {}, '123456');
      await expect(svc.verifyAccountEnrollment('u1', { token: start.challengeToken, code: '000000' })).rejects.toThrow(/Invalid authenticator code/);
      expect(tx.user.update).not.toHaveBeenCalled();
    });
  });

  describe('adding mobile codes next to the app', () => {
    it('needs an app code, makes mobile codes the main way and keeps the app and the backup codes', async () => {
      const { svc, tx, appCode } = appOnly();
      await expect(svc.startPhoneEnrollment('u1', { phone: PHONE })).rejects.toThrow('authenticator app');
      const { token } = await svc.startPhoneEnrollment('u1', { phone: PHONE, currentCode: appCode() });
      const res = await svc.verifyPhoneEnrollment('u1', { token, phone: PHONE, code: '123456' });
      expect(res).toMatchObject({ enabled: true, method: 'sms', backupCodes: null });
      const data = tx.user.update.mock.calls[0][0].data;
      expect(data).toMatchObject({ mfaMethod: 'SMS', phoneE164: PHONE });
      expect(data).not.toHaveProperty('mfaSecretEncrypted');
      expect(tx.userBackupCode.createMany).not.toHaveBeenCalled();
    });

    it('with both on, a new number can be confirmed with the app code instead of the mobile code', async () => {
      const { svc, otp, appCode } = both();
      await expect(svc.startPhoneEnrollment('u1', { phone: OTHER })).rejects.toThrow('code we sent');
      await expect(svc.startPhoneEnrollment('u1', { phone: OTHER, currentCode: appCode(), currentMethod: 'totp' })).resolves.toMatchObject({ token: expect.any(String) });
      // The app code never goes to the mobile-code check.
      expect(otp.verifyVerification).not.toHaveBeenCalled();
    });
  });

  describe('sign-in', () => {
    it('sends the mobile code and offers the app as another method', async () => {
      const { svc, otp } = both();
      const res = await svc.createLoginChallenge('u1', 'owner@example.com');
      expect(otp.sendVerification).toHaveBeenCalledWith('u1', PHONE, 'MFA', 'sms');
      expect(res).toMatchObject({ method: 'sms', codeSent: true, availableMethods: ['sms', 'whatsapp', 'totp', 'backup_code'] });
    });

    it('signs in with an app code when the person chose the app, without checking the mobile code', async () => {
      const { svc, otp, auth, appCode } = both();
      const { challengeToken } = await svc.createLoginChallenge('u1', 'owner@example.com');
      await svc.verifyLogin({ challengeToken, code: appCode(), method: 'totp' });
      expect(otp.verifyVerification).not.toHaveBeenCalled();
      expect(auth.issueSessionForUser).toHaveBeenCalled();
    });

    it('a client that sends no method gets the main way (mobile code), as older apps do', async () => {
      const { svc, otp, auth, appCode } = both();
      const { challengeToken } = await svc.createLoginChallenge('u1', 'owner@example.com');
      // An app code sent as if it were the mobile code is wrong.
      await expect(svc.verifyLogin({ challengeToken, code: appCode() })).rejects.toThrow(/not correct/);
      expect(otp.verifyVerification).toHaveBeenCalledWith('u1', PHONE, 'MFA', expect.any(String), { once: true });
      await svc.verifyLogin({ challengeToken, code: '123456' });
      expect(auth.issueSessionForUser).toHaveBeenCalledTimes(1);
    });

    it('an app-only account still signs in with no method sent', async () => {
      const { svc, otp, auth, appCode } = appOnly();
      const { challengeToken } = await svc.createLoginChallenge('u1', 'owner@example.com');
      await svc.verifyLogin({ challengeToken, code: appCode() });
      expect(otp.verifyVerification).not.toHaveBeenCalled();
      expect(auth.issueSessionForUser).toHaveBeenCalled();
    });

    it('a wrong app code counts towards the same lock as a wrong mobile code', async () => {
      const { svc, prisma } = both();
      const { challengeToken } = await svc.createLoginChallenge('u1', 'owner@example.com');
      await expect(svc.verifyLogin({ challengeToken, code: '000000', method: 'totp' })).rejects.toThrow(/Invalid authenticator code\. \d tries left/);
      await expect(svc.verifyLogin({ challengeToken, code: '000000', method: 'sms' })).rejects.toThrow(/not correct\. \d tries left/);
      // One try is reserved per guess on the one challenge, whichever way it came from.
      const reserved = prisma.authChallenge.updateMany.mock.calls.filter(([arg]: [{ data?: { attemptCount?: unknown } }]) => arg.data?.attemptCount);
      expect(reserved).toHaveLength(2);
    });

    it('a way that is not on is refused without using up a try', async () => {
      const mobileOnly = setup({ mfaEnabled: true, mfaMethod: 'SMS', phoneE164: PHONE });
      const { challengeToken } = await mobileOnly.svc.createLoginChallenge('u1', 'owner@example.com');
      const before = mobileOnly.prisma.authChallenge.updateMany.mock.calls.length;
      await expect(mobileOnly.svc.verifyLogin({ challengeToken, code: '123456', method: 'totp' })).rejects.toThrow('Authenticator app is not configured');
      expect(mobileOnly.prisma.authChallenge.updateMany.mock.calls.length).toBe(before);

      const app = appOnly();
      const challenge = await app.svc.createLoginChallenge('u1', 'owner@example.com');
      await expect(app.svc.verifyLogin({ challengeToken: challenge.challengeToken, code: '123456', method: 'sms' })).rejects.toThrow('Codes to a mobile are not on');
    });
  });

  describe('settings', () => {
    it('confirming a change takes the main way unless the other is named', async () => {
      const { svc, otp, appCode } = both();
      await expect(svc.regenerateBackupCodes('u1', { code: '123456' })).resolves.toMatchObject({ backupCodes: expect.any(Array) });
      expect(otp.verifyVerification).toHaveBeenCalledTimes(1);
      await expect(svc.regenerateBackupCodes('u1', { code: appCode(), method: 'totp' })).resolves.toMatchObject({ backupCodes: expect.any(Array) });
      expect(otp.verifyVerification).toHaveBeenCalledTimes(1);
    });

    it('turning two-step off clears both ways', async () => {
      const { svc, tx, appCode } = both();
      await svc.disableAccountMfa('u1', { code: appCode(), method: 'totp' });
      expect(tx.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { mfaEnabled: false, mfaMethod: null, mfaEnrolledAt: null, mfaSecretEncrypted: null } });
    });

    it('removing the app keeps mobile codes, and forgets trusted devices', async () => {
      const { svc, tx } = both();
      await expect(svc.removeMethod('u1', { remove: 'totp', code: '000000' })).rejects.toThrow('not correct');
      const res = await svc.removeMethod('u1', { remove: 'totp', code: '123456' });
      expect(res).toEqual({ mobile: true, app: false, method: 'sms' });
      expect(tx.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { mfaSecretEncrypted: null } });
      expect(tx.trustedMfaDevice.updateMany).toHaveBeenCalled();
    });

    it('removing mobile codes keeps the app as the way, with the number left on the account', async () => {
      const { svc, tx, appCode } = both();
      const res = await svc.removeMethod('u1', { remove: 'sms', code: appCode(), method: 'totp' });
      expect(res).toEqual({ mobile: false, app: true, method: 'totp' });
      expect(tx.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { mfaMethod: 'TOTP' } });
    });

    it('cannot remove the only way: turn two-step off instead', async () => {
      const mobileOnly = setup({ mfaEnabled: true, mfaMethod: 'SMS', phoneE164: PHONE });
      await expect(mobileOnly.svc.removeMethod('u1', { remove: 'sms', code: '123456' })).rejects.toThrow('Add the other way first');
      const app = appOnly();
      await expect(app.svc.removeMethod('u1', { remove: 'totp', code: app.appCode() })).rejects.toThrow('Add the other way first');
      expect(mobileOnly.tx.user.update).not.toHaveBeenCalled();
      expect(app.tx.user.update).not.toHaveBeenCalled();
    });

    describe('wrong codes typed as proof', () => {
      const saidTo = (work: Promise<unknown>) => work.then(
        () => 'done',
        (error: BadRequestException) => error.getResponse() as { code?: string; message: string; details?: { retryAfterSeconds: number } },
      );

      it('add up over every change and both ways; after the last one not even the right code is looked at', async () => {
        const { svc, otp, tx, appCode } = both();
        const changes = [
          () => svc.regenerateBackupCodes('u1', { code: '000000', method: 'totp' }),
          () => svc.disableAccountMfa('u1', { code: '000000' }),
          () => svc.removeMethod('u1', { remove: 'sms', code: '000000', method: 'totp' }),
          () => svc.startPhoneEnrollment('u1', { phone: OTHER, currentCode: '000000' }),
        ];
        const words = [];
        for (const change of changes) words.push(await saidTo(change()));
        expect(words).toMatchObject([{ message: 'Invalid authenticator code.' }, { code: 'CODE_WRONG' }, { message: 'Invalid authenticator code.' }, { code: 'CODE_WRONG' }]);
        const last = await saidTo(svc.disableAccountMfa('u1', { code: '000000', method: 'totp' }));
        expect(last).toMatchObject({ code: 'TOO_MANY_CODES', message: 'Too many wrong codes. Try again in 30 minutes.', details: { retryAfterSeconds: expect.any(Number) } });
        expect(changes.length + 1).toBe(MAX_WRONG_CODES);

        const asked = otp.verifyVerification.mock.calls.length;
        for (const proof of [{ code: '123456' }, { code: appCode(), method: 'totp' as const }]) expect(await saidTo(svc.disableAccountMfa('u1', proof))).toMatchObject({ code: 'TOO_MANY_CODES' });
        expect(otp.verifyVerification).toHaveBeenCalledTimes(asked);
        expect(tx.user.update).not.toHaveBeenCalled();
      });

      it('leave the sign-in alone: the login is not locked, and has all its tries', async () => {
        const { svc, auth, prisma, appCode } = both();
        for (let i = 0; i <= MAX_WRONG_CODES; i += 1) await saidTo(svc.regenerateBackupCodes('u1', { code: '000000', method: 'totp' }));
        expect(auth.lockAccountForMfa).not.toHaveBeenCalled();
        const { challengeToken } = await svc.createLoginChallenge('u1', 'owner@example.com');
        await expect(svc.verifyLogin({ challengeToken, code: '000000', method: 'totp' })).rejects.toThrow('4 tries left');
        // What the lock of the sign-in adds up are its own codes alone.
        expect(prisma.authChallenge.aggregate).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ purpose: 'LOGIN_MFA_VERIFY' }) }));
        await svc.verifyLogin({ challengeToken, code: appCode(), method: 'totp' });
        expect(auth.issueSessionForUser).toHaveBeenCalledTimes(1);
      });

      it('are cleared by a right one, and by the time', async () => {
        const { svc, tries } = both();
        for (let round = 0; round < 2; round += 1) {
          for (let i = 1; i < MAX_WRONG_CODES; i += 1) await saidTo(svc.regenerateBackupCodes('u1', { code: '000000' }));
          expect(await saidTo(svc.regenerateBackupCodes('u1', { code: '123456' }))).toBe('done');
        }
        for (let i = 0; i < MAX_WRONG_CODES; i += 1) await saidTo(svc.regenerateBackupCodes('u1', { code: '000000' }));
        expect(await saidTo(svc.regenerateBackupCodes('u1', { code: '123456' }))).toMatchObject({ code: 'TOO_MANY_CODES' });
        for (const row of tries) row.expiresAt = new Date(Date.now() - 1);
        expect(await saidTo(svc.regenerateBackupCodes('u1', { code: '123456' }))).toBe('done');
      });

      it('are only wrong codes: not one that has ended, none at all, or one for a way that is not on', async () => {
        const { svc, otp, tries } = both();
        for (const code of ['CODE_ENDED', 'CODE_TRIES_USED'] as const) {
          otp.verifyVerification.mockRejectedValueOnce(new BadRequestException(refusal(400, code, 'Request a new one.')));
          expect(await saidTo(svc.regenerateBackupCodes('u1', { code: '123456' }))).toMatchObject({ code });
        }
        expect(tries.map(({ attemptCount }) => attemptCount)).toEqual([0]);

        const mobileOnly = setup({ mfaEnabled: true, mfaMethod: 'SMS', phoneE164: PHONE });
        expect(await saidTo(mobileOnly.svc.disableAccountMfa('u1', { code: '000000', method: 'totp' }))).toMatchObject({ message: 'Invalid authenticator code.' });
        expect(await saidTo(mobileOnly.svc.startPhoneEnrollment('u1', { phone: OTHER }))).toMatchObject({ message: 'Enter the code we sent to your mobile.' });
        expect(mobileOnly.tries).toEqual([]);
      });
    });

    it('the step-up fallback accepts an app code from an account that has both', async () => {
      const { svc, appCode } = both();
      await expect(svc.verifyAuthenticatorCode('u1', appCode())).resolves.toBe(true);
      await expect(svc.verifyAuthenticatorCode('u1', '000000')).resolves.toBe(false);
    });
  });
});
