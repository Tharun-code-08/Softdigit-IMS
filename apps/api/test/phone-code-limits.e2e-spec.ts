import { randomUUID } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { SmsSendError } from '../src/common/otp/aws-sms-otp.provider';
import type { OtpProvider } from '../src/common/otp/otp-provider';
import { CHALLENGE_LIMITS, OTP_HOURLY_LIMIT, OtpService, type OtpRequester } from '../src/common/otp/otp.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';

/** The limits of codes by phone on a real database, for requests that come at the same moment. Nothing is sent. */
(process.env.DATABASE_URL ? describe : describe.skip)('Limits of codes by phone (e2e)', () => {
  const tag = randomUUID().slice(0, 8);
  const phones: string[] = [];
  let prisma: PrismaService;
  jest.setTimeout(120_000);

  const number = () => {
    const phone = `+919${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
    phones.push(phone);
    return phone;
  };
  const service = (cap = 1_000_000) => new OtpService(prisma, new ConfigService({ OTP_PROVIDER: 'dummy', NODE_ENV: 'test', OTP_DAILY_SMS_CAP: cap }));
  /** In place of the provider: how many it sent. With `works: false` it sends none. */
  const counted = (otp: OtpService, { works = true } = {}) => {
    const sent: string[] = [];
    const provider: OtpProvider = {
      name: 'dummy', verify: async () => false,
      send: async (phone) => {
        await new Promise((done) => setTimeout(done, 20));
        if (!works) throw new SmsSendError('down');
        sent.push(phone);
        return { codeHash: 'x' };
      },
    };
    (otp as unknown as { provider: OtpProvider }).provider = provider;
    return sent;
  };
  let seq = 0;
  /** An invited number in the HR app: a real code without an account. */
  const ask = (otp: OtpService, phoneE164: string, requester: OtpRequester = {}) =>
    otp.startChallenge({ userId: null, phoneE164, purpose: 'SIGN_IN', invited: true, requester: { deviceId: `device-pc-${tag}-${++seq}`, ...requester } })
      .then(() => 'sent', (error: { getResponse?: () => { code?: string } }) => { if (!error.getResponse) throw error; return error.getResponse().code; });
  const atOnce = async (times: number, one: (n: number) => Promise<string | undefined>) => {
    const answers = await Promise.all(Array.from({ length: times }, (_, n) => one(n)));
    return Object.fromEntries([...new Set(answers)].sort().map((answer) => [answer, answers.filter((each) => each === answer).length]));
  };
  const stored = (where: object) => TenantContext.runWithSystemAccess(() => prisma.phoneVerification.count({ where }));

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
  });
  afterAll(async () => {
    if (!prisma) return;
    await TenantContext.runWithSystemAccess(() => prisma.phoneVerification.deleteMany({ where: { phoneE164: { in: phones } } }));
    await prisma.$disconnect();
  });

  it('one number: five in an hour, whoever asks', async () => {
    const otp = service();
    const [sent, phone] = [counted(otp), number()];
    expect(await atOnce(12, () => ask(otp, phone))).toEqual({ CODE_LIMIT: 12 - CHALLENGE_LIMITS.numberPerHour, sent: CHALLENGE_LIMITS.numberPerHour });
    expect(sent).toHaveLength(CHALLENGE_LIMITS.numberPerHour);
    expect(await stored({ phoneE164: phone })).toBe(CHALLENGE_LIMITS.numberPerHour);
  });

  it('one address and one phone, for many numbers', async () => {
    const otp = service();
    const sent = counted(otp);
    const ip = `pc-${tag}`;
    expect(await atOnce(16, () => ask(otp, number(), { ip }))).toEqual({ CODE_LIMIT: 6, sent: CHALLENGE_LIMITS.ip.perTenMinutes });
    expect(await atOnce(8, () => ask(otp, number(), { deviceId: `device-pc-${tag}-one` }))).toEqual({ CODE_LIMIT: 5, sent: CHALLENGE_LIMITS.device.perTenMinutes });
    expect(sent).toHaveLength(CHALLENGE_LIMITS.ip.perTenMinutes + CHALLENGE_LIMITS.device.perTenMinutes);
  });

  it('all codes of a day', async () => {
    const before = await stored({ sentAt: { gt: new Date(Date.now() - 86_400_000) }, provider: { not: 'none' } });
    const otp = service(before + 3);
    const sent = counted(otp);
    expect(await atOnce(8, () => ask(otp, number()))).toEqual({ CODE_NOT_SENT: 5, sent: 3 });
    expect(sent).toHaveLength(3);
  });

  it('a code that was not sent does not count', async () => {
    const otp = service();
    const phone = number();
    counted(otp, { works: false });
    expect(await atOnce(CHALLENGE_LIMITS.numberPerHour, () => ask(otp, phone))).toEqual({ CODE_NOT_SENT: CHALLENGE_LIMITS.numberPerHour });
    expect(await stored({ phoneE164: phone })).toBe(0);
    counted(otp);
    expect(await ask(otp, phone)).toBe('sent');
  });

  it('codes for people who are signed in: one of two at the same moment, the other one waits', async () => {
    const { id: roleId } = await prisma.role.findFirstOrThrow();
    const { id: userId } = await prisma.user.create({ data: { name: 'Codes', email: `pc-${tag}@e2e.local`, passwordHash: 'x', roleId } });
    try {
      const otp = service();
      const [sent, phone] = [counted(otp), number()];
      const send = () => otp.sendVerification(userId, phone, 'MFA').then(() => 'sent', (error: { getResponse: () => { code?: string } }) => error.getResponse().code);
      expect(await atOnce(OTP_HOURLY_LIMIT, send)).toEqual({ CODE_LIMIT: OTP_HOURLY_LIMIT - 1, sent: 1 });
      expect(sent).toHaveLength(1);
    } finally {
      await TenantContext.runWithSystemAccess(() => prisma.phoneVerification.deleteMany({ where: { userId } }));
      await prisma.user.delete({ where: { id: userId } });
    }
  });
});
