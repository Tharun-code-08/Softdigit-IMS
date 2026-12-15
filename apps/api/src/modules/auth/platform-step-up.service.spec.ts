import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import { platformStepUpPassValid, signInFingerprint } from '@/common/auth/platform-step-up';
import { PlatformStepUpService } from './platform-step-up.service';

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const bearer = 'Bearer eyJhbGciOiJIUzI1NiJ9.admin-access-token.sig';
const other = 'Bearer eyJhbGciOiJIUzI1NiJ9.admin-other-sign-in.sig';

function setup(account: Partial<{ mfaEnabled: boolean; mfaSecretEncrypted: string | null }> = {}) {
  const challenges: Array<Record<string, unknown>> = [];
  const authChallenge = {
    findFirst: jest.fn(async ({ where }: { where: Record<string, unknown> }) =>
      challenges.find((c) => c.tokenHash === where.tokenHash && (!where.expiresAt || (c.expiresAt as Date) > (where.expiresAt as { gt: Date }).gt)) ?? null),
    create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
      const row = { id: `c${challenges.length + 1}`, attemptCount: 0, consumedAt: null, ...data };
      challenges.push(row);
      return row;
    }),
    updateMany: jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
      const rows = challenges.filter((c) => (!where.id || c.id === where.id) && (where.consumedAt !== null || c.consumedAt === null));
      for (const r of rows) {
        if (data.attemptCount) r.attemptCount = (r.attemptCount as number) + 1;
        if (data.consumedAt) r.consumedAt = data.consumedAt;
      }
      return { count: rows.length };
    }),
  };
  const tx = { $executeRaw: jest.fn(), authChallenge };
  const prisma = {
    user: { findUniqueOrThrow: jest.fn(async () => ({ name: 'Ops', email: 'ops@example.com', mfaEnabled: true, mfaSecretEncrypted: 'enc', ...account })) },
    authChallenge,
    $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const mfa = { verifyAuthenticatorCode: jest.fn(async () => true) };
  const mail = { isConfigured: jest.fn(() => true), sendPlatformMail: jest.fn(async () => undefined) };
  const otp = { testCode: jest.fn(() => null) };
  const config = new ConfigService({ JWT_SECRET: 'test-jwt-secret-that-is-long-enough' });
  const service = new PlatformStepUpService(prisma as never, config, mfa as never, mail as never, otp as never);
  return { service, prisma, mfa, mail, challenges, config };
}

describe('PlatformStepUpService (release 13)', () => {
  it('gives a pass for a fresh authenticator code, tied to this sign-in, and refuses the same code again', async () => {
    const { service, config } = setup();
    const pass = await service.verify({ id: 'admin-1' }, '123456', undefined, { authorization: bearer });
    expect(platformStepUpPassValid(config, pass.token, 'admin-1', signInFingerprint(bearer))).toBe(true);
    expect(platformStepUpPassValid(config, pass.token, 'admin-1', signInFingerprint(other))).toBe(false);
    await expect(service.verify({ id: 'admin-1' }, '123456', undefined, { authorization: bearer })).rejects.toThrow('already used');
  });

  it('refuses a wrong authenticator code, and an admin without an authenticator must use email', async () => {
    const wrong = setup();
    wrong.mfa.verifyAuthenticatorCode.mockResolvedValueOnce(false);
    await expect(wrong.service.verify({ id: 'admin-1' }, '000001', undefined, { authorization: bearer })).rejects.toThrow('not correct');
    const none = setup({ mfaSecretEncrypted: null });
    await expect(none.service.verify({ id: 'admin-1' }, '000001', undefined, { authorization: bearer })).rejects.toThrow('by email');
    expect((await none.service.options({ id: 'admin-1' })).authenticator).toBe(false);
  });

  it('emails a code that works once, only for the sign-in that asked for it', async () => {
    const { service, mail, challenges } = setup();
    const started = await service.startEmailCode({ id: 'admin-1' }, { authorization: bearer });
    expect(mail.sendPlatformMail).toHaveBeenCalledWith(expect.objectContaining({ sensitive: true, to: 'ops@example.com' }));
    const sent = String((mail.sendPlatformMail.mock.calls[0] as unknown as [{ text: string }])[0].text);
    const code = /is (\d{6})\./.exec(sent)![1];
    expect(challenges[0]).toMatchObject({ tokenHash: sha256(started.ticket), codeHash: sha256(`${started.ticket}:${code}`) });
    await expect(service.verify({ id: 'admin-1' }, code, started.ticket, { authorization: other })).rejects.toThrow('expired');
    const pass = await service.verify({ id: 'admin-1' }, code, started.ticket, { authorization: bearer });
    expect(pass.token).toEqual(expect.any(String));
    await expect(service.verify({ id: 'admin-1' }, code, started.ticket, { authorization: bearer })).rejects.toThrow('expired');
  });

  it('needs a signed-in bearer token', async () => {
    const { service } = setup();
    await expect(service.verify({ id: 'admin-1' }, '123456', undefined, { authorization: undefined })).rejects.toThrow('Sign in again');
  });
});
