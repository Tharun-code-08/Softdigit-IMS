import { noEmailAddress } from '../../common/auth/no-email';
import { createHash } from 'crypto';
import { EMAIL_CODE_MAX_ATTEMPTS, PhoneSignInService } from './phone-sign-in.service';

const PHONE = '+919876543210';

function setup(opts: { user?: Record<string, unknown> | null; knows?: boolean; challengeUserId?: string | null; trusted?: boolean } = {}) {
  const user = opts.user === undefined ? null : opts.user;
  const prisma = {
    user: { findFirst: jest.fn().mockResolvedValue(user), findUnique: jest.fn().mockResolvedValue(user) },
    authChallenge: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), create: jest.fn(), findFirst: jest.fn().mockResolvedValue(null) },
  };
  const otp = {
    available: () => true, isTestMode: () => false, testCode: () => null,
    startChallenge: jest.fn().mockResolvedValue({ ticket: 't', expiresAt: new Date() }),
    verifyChallenge: jest.fn().mockResolvedValue({ id: 'c', userId: opts.challengeUserId ?? null, phoneE164: PHONE }),
  };
  const auth = { issueSessionForUser: jest.fn().mockResolvedValue({ accessToken: 'a' }) };
  const mfa = { createLoginChallenge: jest.fn().mockResolvedValue({ mfaRequired: true }) };
  const devices = { isTrusted: jest.fn().mockResolvedValue(opts.trusted ?? false) };
  const mail = { isConfigured: () => true, sendPlatformMail: jest.fn().mockResolvedValue({}) };
  const staffJoin = { knowsNumber: jest.fn().mockResolvedValue(opts.knows ?? false), openWithProvenNumber: jest.fn().mockResolvedValue('u1'), endIfHiddenMeanwhile: jest.fn(), openWithHrCode: jest.fn().mockResolvedValue({ userId: 'u1', companyId: 'c1' }) };
  const service = new PhoneSignInService(prisma as never, otp as never, auth as never, mfa as never, devices as never, mail as never, staffJoin as never);
  return { service, prisma, otp, auth, mfa, mail, staffJoin };
}
const staff = (extra = {}) => ({ id: 'u1', name: 'Selvi', email: noEmailAddress(), isActive: true, deletedAt: null, phoneE164: PHONE, mfaEnabled: false, ...extra });

describe('PhoneSignInService in the HR app', () => {
  it('sends a real code to an invited number, and answers every number the same', async () => {
    const [invited, unknown] = [setup({ knows: true }), setup()];
    const answers = await Promise.all([invited, unknown].map(({ service }) => service.start('9876543210', {}, null, 'hr-app')));
    expect(Object.keys(answers[0])).toEqual(Object.keys(answers[1]));
    expect(invited.otp.startChallenge).toHaveBeenCalledWith(expect.objectContaining({ userId: null, invited: true }));
    expect(unknown.otp.startChallenge).toHaveBeenCalledWith(expect.objectContaining({ userId: null, invited: false }));
  });

  it.each(['hr-app', 'mobile-app'])('tells who asks for a code: the phone, the address and the app (%s)', async (client) => {
    const { service, otp } = setup();
    await service.start('9876543210', { deviceId: 'device-1', ip: '10.0.0.1' }, null, client);
    expect(otp.startChallenge).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'SIGN_IN', requester: { deviceId: 'device-1', ip: '10.0.0.1', client } }));
  });

  it('the stock app does not know invited numbers, and cannot finish a sign-in the HR app started', async () => {
    const { service, otp, staffJoin } = setup({ knows: true });
    await service.start('9876543210', {}, null, 'mobile-app');
    expect(otp.startChallenge).toHaveBeenCalledWith(expect.objectContaining({ invited: false }));
    await expect(service.verify('t', '123456', { client: 'mobile-app' })).rejects.toThrow('can no longer be used');
    expect(staffJoin.openWithProvenNumber).not.toHaveBeenCalled();
  });

  it('joins and signs in without an emailed code when the login has no email', async () => {
    const { service, auth, mail } = setup({ user: staff() });
    await expect(service.verify('t', '123456', { client: 'hr-app' })).resolves.toMatchObject({ mfaRequired: false });
    expect(auth.issueSessionForUser).toHaveBeenCalledWith('u1', expect.objectContaining({ method: 'phone' }));
    expect(mail.sendPlatformMail).not.toHaveBeenCalled();
  });

  it('still asks for two-step, and for the emailed code when there is an email', async () => {
    const twoStep = setup({ user: staff({ mfaEnabled: true }), challengeUserId: 'u1' });
    await expect(twoStep.service.verify('t', '123456', { client: 'hr-app' })).resolves.toEqual({ mfaRequired: true });
    // The second step remembers that the number was proven.
    expect(twoStep.mfa.createLoginChallenge).toHaveBeenCalledWith('u1', expect.any(String), expect.objectContaining({ method: 'phone' }));
    expect(twoStep.mail.sendPlatformMail).not.toHaveBeenCalled();
    const withEmail = setup({ user: staff({ email: 'owner@example.com' }), challengeUserId: 'u1' });
    await expect(withEmail.service.verify('t', '123456', { client: 'hr-app' })).resolves.toMatchObject({ emailCodeRequired: true });
    expect(withEmail.auth.issueSessionForUser).not.toHaveBeenCalled();
  });

  it('says that a number is closed, and that a code could not be emailed', async () => {
    const closed = setup({ user: staff({ isActive: false }), challengeUserId: 'u1' });
    await expect(closed.service.verify('t', '123456', { client: 'hr-app' })).rejects.toMatchObject({ response: { statusCode: 401, code: 'NUMBER_CLOSED' } });
    const noMail = setup({ user: staff({ email: 'owner@example.com' }), challengeUserId: 'u1' });
    noMail.mail.sendPlatformMail.mockRejectedValue(new Error('down'));
    await expect(noMail.service.verify('t', '123456', { client: 'hr-app' })).rejects.toMatchObject({ response: { statusCode: 503, code: 'CODE_NOT_SENT' } });
  });

  it('says whether the emailed code is wrong, has ended, or has no tries left', async () => {
    const { service, prisma } = setup({ user: staff({ email: 'owner@example.com' }) });
    const verify = (code = '111111') => service.verifyEmailCode('t', code, { client: 'hr-app', deviceId: 'd1' });
    const challenge = (attemptCount = 0) => ({
      id: 'c', userId: 'u1', consumedAt: null, expiresAt: new Date(Date.now() + 60_000), deviceId: 'd1', attemptCount,
      codeHash: createHash('sha256').update('t:123456').digest('hex'),
    });
    await expect(verify()).rejects.toMatchObject({ response: { statusCode: 400, code: 'CODE_ENDED' } });
    prisma.authChallenge.findFirst.mockResolvedValue(challenge());
    await expect(verify()).rejects.toMatchObject({ response: { statusCode: 400, code: 'CODE_WRONG' } });
    prisma.authChallenge.findFirst.mockResolvedValue(challenge(EMAIL_CODE_MAX_ATTEMPTS - 1));
    await expect(verify()).rejects.toMatchObject({ response: { statusCode: 400, code: 'CODE_TRIES_USED' } });
    prisma.authChallenge.updateMany.mockResolvedValue({ count: 0 });
    await expect(verify()).rejects.toMatchObject({ response: { statusCode: 400, code: 'CODE_TRIES_USED' } });
  });

  it("marks a sign-in with HR's code, so it never counts as the person's own number", async () => {
    const { service, auth } = setup();
    await service.verifyHrCode('9876543210', '123456', { client: 'hr-app' });
    expect(auth.issueSessionForUser).toHaveBeenCalledWith('u1', expect.objectContaining({ method: 'hr_code' }), 'c1');
  });
});
