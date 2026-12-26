import { ConfigService } from '@nestjs/config';
import { SendTextMessageCommand } from '@aws-sdk/client-pinpoint-sms-voice-v2';
import { createHash } from 'crypto';
import { otpProviderProblem } from '../../config/env.validation';
import { readAwsSmsConfig, smsText, type AwsSmsConfig } from './aws-sms-config';
import { AwsSmsOtpProvider, SmsSendError } from './aws-sms-otp.provider';
import { OtpService } from './otp.service';

const PHONE = '+919876543210';
const full: Record<string, string> = {
  OTP_AWS_REGION: 'ap-south-1',
  OTP_AWS_ACCESS_KEY_ID: 'AKIAEXAMPLEONLY',
  OTP_AWS_SECRET_ACCESS_KEY: 'example-secret-only',
  OTP_SMS_SENDER_ID: 'sftdgt',
  OTP_DLT_ENTITY_ID: '1101234567890123456',
  OTP_DLT_TEMPLATE_ID_SIGN_IN: '1107000000000000001',
  OTP_SMS_TEXT_SIGN_IN: 'Your SoftdigitIMS sign-in code is {code}. It expires in 10 minutes. Do not share it.',
  OTP_DLT_TEMPLATE_ID_LINK: '1107000000000000002',
  OTP_SMS_TEXT_LINK: 'Your SoftdigitIMS code to add this number is {code}. Do not share it.',
  OTP_DLT_TEMPLATE_ID_SIGN_UP: '1107000000000000003',
  OTP_SMS_TEXT_SIGN_UP: 'Your SoftdigitIMS sign-up code is {code}. Do not share it.',
  OTP_DLT_TEMPLATE_ID_TRIAL: '1107000000000000004',
  OTP_SMS_TEXT_TRIAL: 'Your SoftdigitIMS free trial code is {code}. Do not share it.',
};
const config = (): AwsSmsConfig => readAwsSmsConfig(full).config!;
const fakeClient = (impl: (cmd: SendTextMessageCommand) => unknown = () => ({ MessageId: 'm-1' })) => ({ send: jest.fn(async (cmd: SendTextMessageCommand) => impl(cmd)) });

describe('AWS text-message settings (mobile A7)', () => {
  it('reads a complete set, upper-casing the sender ID', () => {
    const { config: c, problems } = readAwsSmsConfig(full);
    expect(problems).toEqual([]);
    expect(c).toMatchObject({ region: 'ap-south-1', senderId: 'SFTDGT', entityId: '1101234567890123456', configurationSet: null });
    expect(c!.templates.TRIAL.templateId).toBe('1107000000000000004');
  });

  it('lists every problem at once', () => {
    const { config: c, problems } = readAwsSmsConfig({
      ...full, OTP_AWS_REGION: 'us-east-1', OTP_SMS_SENDER_ID: 'SOFTDIGIT', OTP_DLT_ENTITY_ID: 'abc',
      OTP_SMS_TEXT_LINK: 'No code here', OTP_SMS_TEXT_TRIAL: '{code} and {code}', OTP_DLT_TEMPLATE_ID_SIGN_UP: '',
    });
    expect(c).toBeNull();
    expect(problems.join('\n')).toEqual(expect.stringContaining('ap-south-1 (Mumbai) or ap-south-2'));
    expect(problems.join('\n')).toEqual(expect.stringContaining('OTP_SMS_SENDER_ID must be the 6-letter DLT header'));
    expect(problems.join('\n')).toEqual(expect.stringContaining('OTP_DLT_ENTITY_ID must be the numeric'));
    expect(problems.join('\n')).toEqual(expect.stringContaining('OTP_SMS_TEXT_LINK must contain {code} exactly once'));
    expect(problems.join('\n')).toEqual(expect.stringContaining('OTP_SMS_TEXT_TRIAL must contain {code} exactly once'));
    expect(problems.join('\n')).toEqual(expect.stringContaining('OTP_DLT_TEMPLATE_ID_SIGN_UP is not set'));
  });

  it('fills in only the code', () => {
    expect(smsText(config(), 'SIGN_IN', '042317')).toBe('Your SoftdigitIMS sign-in code is 042317. It expires in 10 minutes. Do not share it.');
  });

  it('production refuses to start half set up, and starts when complete', () => {
    expect(otpProviderProblem({ NODE_ENV: 'production', OTP_PROVIDER: 'aws-sms', ...full, OTP_DLT_ENTITY_ID: '' })).toMatch(/not fully set up: OTP_DLT_ENTITY_ID is not set/);
    expect(otpProviderProblem({ NODE_ENV: 'production', OTP_PROVIDER: 'aws-sms', ...full })).toBeNull();
    expect(otpProviderProblem({ NODE_ENV: 'development', OTP_PROVIDER: 'aws-sms' })).toBeNull();
  });
});

describe('AwsSmsOtpProvider (mobile A7)', () => {
  it('sends the purpose’s registered text with the DLT entity and template, from the sender ID, as transactional', async () => {
    const client = fakeClient();
    const provider = new AwsSmsOtpProvider(config(), 'jwt-secret', client);
    await provider.send(PHONE, 'SIGN_UP');
    const input = client.send.mock.calls[0][0].input;
    expect(input).toMatchObject({
      DestinationPhoneNumber: PHONE,
      OriginationIdentity: 'SFTDGT',
      MessageType: 'TRANSACTIONAL',
      DestinationCountryParameters: { IN_ENTITY_ID: '1101234567890123456', IN_TEMPLATE_ID: '1107000000000000003' },
    });
    expect(input.MessageBody).toMatch(/^Your SoftdigitIMS sign-up code is \d{6}\. Do not share it\.$/);
    expect(input.DryRun).toBeUndefined();
    expect(input.ConfigurationSetName).toBeUndefined();
  });

  it('keeps only a keyed hash of the code, which verifies the sent code and nothing else', async () => {
    const client = fakeClient();
    const provider = new AwsSmsOtpProvider(config(), 'jwt-secret', client);
    const { codeHash } = await provider.send(PHONE, 'SIGN_IN');
    const code = /(\d{6})/.exec(client.send.mock.calls[0][0].input.MessageBody!)![1];
    expect(codeHash).not.toBe(createHash('sha256').update(code).digest('hex'));
    expect(codeHash).not.toContain(code);
    await expect(provider.verify({ codeHash }, code)).resolves.toBe(true);
    await expect(provider.verify({ codeHash }, code === '000000' ? '000001' : '000000')).resolves.toBe(false);
    await expect(provider.verify({ codeHash: null }, code)).resolves.toBe(false);
    // Another server secret gives another hash: a copied table alone cannot be checked against codes.
    await expect(new AwsSmsOtpProvider(config(), 'other-secret', client).verify({ codeHash }, code)).resolves.toBe(false);
  });

  it('a failed send is reported as not sent', async () => {
    const provider = new AwsSmsOtpProvider(config(), 'jwt-secret', fakeClient(() => { throw Object.assign(new Error('Throttled'), { name: 'ThrottlingException' }); }));
    await expect(provider.send(PHONE, 'SIGN_IN')).rejects.toBeInstanceOf(SmsSendError);
  });

  it('a dry run asks AWS to check without sending, and the configuration set is used when given', async () => {
    const client = fakeClient();
    const withSet = readAwsSmsConfig({ ...full, OTP_SMS_CONFIGURATION_SET: 'otp-logs' }).config!;
    await new AwsSmsOtpProvider(withSet, 'jwt-secret', client).send(PHONE, 'TRIAL', { dryRun: true });
    expect(client.send.mock.calls[0][0].input).toMatchObject({ DryRun: true, ConfigurationSetName: 'otp-logs' });
  });

  it('needs the server secret to protect stored codes', () => {
    expect(() => new AwsSmsOtpProvider(config(), '', fakeClient())).toThrow('JWT_SECRET');
  });
});

describe('OtpService with the AWS provider (mobile A7)', () => {
  const prisma = () => {
    const db = {
      phoneVerification: {
        findFirst: jest.fn().mockResolvedValue(null), count: jest.fn().mockResolvedValue(0), deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }), create: jest.fn().mockResolvedValue({ id: 'new' }), update: jest.fn(), findUnique: jest.fn(),
      },
      $executeRaw: jest.fn(),
      $transaction: jest.fn((work: (tx: unknown) => Promise<unknown>): Promise<unknown> => work(db)),
    };
    return db;
  };

  it('is on with a complete set, and off (not crashing) when settings are missing outside production', () => {
    const on = new OtpService(prisma() as never, new ConfigService({ OTP_PROVIDER: 'aws-sms', NODE_ENV: 'development', JWT_SECRET: 's', ...full }));
    expect(on.available()).toBe(true);
    expect(on.isTestMode()).toBe(false);
    expect(on.testCode()).toBeNull();
    const off = new OtpService(prisma() as never, new ConfigService({ OTP_PROVIDER: 'aws-sms', NODE_ENV: 'development', JWT_SECRET: 's' }));
    expect(off.available()).toBe(false);
  });

  it('a send AWS refuses becomes a plain "try again", and no code stays stored', async () => {
    const db = prisma();
    const service = new OtpService(db as never, new ConfigService({ OTP_PROVIDER: 'aws-sms', NODE_ENV: 'development', JWT_SECRET: 's', ...full }));
    (service as unknown as { provider: AwsSmsOtpProvider }).provider = new AwsSmsOtpProvider(config(), 's', fakeClient(() => { throw new Error('down'); }));
    await expect(service.startChallenge({ userId: 'u1', phoneE164: PHONE, purpose: 'SIGN_IN', requester: { deviceId: 'd1' } })).rejects.toMatchObject({
      message: expect.stringContaining('couldn’t send the code'), response: { statusCode: 503, code: 'CODE_NOT_SENT' },
    });
    await expect(service.sendVerification('u1', PHONE, 'TRIAL')).rejects.toThrow('couldn’t send the code');
    expect(db.phoneVerification.deleteMany.mock.calls).toEqual([[{ where: { id: 'new' } }], [{ where: { id: 'new' } }]]);
    expect(db.phoneVerification.update).not.toHaveBeenCalled();
  });
});

describe('ILDO route: international, no DLT registration', () => {
  const ildo: Record<string, string> = {
    OTP_SMS_ROUTE: 'ILDO',
    OTP_AWS_REGION: 'ap-south-1',
    OTP_SMS_TEXT_SIGN_IN: full.OTP_SMS_TEXT_SIGN_IN,
    OTP_SMS_TEXT_LINK: full.OTP_SMS_TEXT_LINK,
    OTP_SMS_TEXT_SIGN_UP: full.OTP_SMS_TEXT_SIGN_UP,
    OTP_SMS_TEXT_TRIAL: full.OTP_SMS_TEXT_TRIAL,
  };

  it('needs only the region and the four texts: no keys, sender ID, entity or template IDs', () => {
    const { config: c, problems } = readAwsSmsConfig(ildo);
    expect(problems).toEqual([]);
    expect(c).toMatchObject({ route: 'ildo', region: 'ap-south-1', accessKeyId: null, secretAccessKey: null, senderId: null, entityId: null });
    expect(c!.templates.SIGN_IN).toEqual({ templateId: null, text: full.OTP_SMS_TEXT_SIGN_IN });
    expect(otpProviderProblem({ NODE_ENV: 'production', OTP_PROVIDER: 'aws-sms', ...ildo })).toBeNull();
  });

  it('still reports a missing text, a bad region and half a key pair', () => {
    const { config: c, problems } = readAwsSmsConfig({ ...ildo, OTP_AWS_REGION: 'mumbai', OTP_SMS_TEXT_TRIAL: '', OTP_AWS_ACCESS_KEY_ID: 'AKIAEXAMPLEONLY' });
    expect(c).toBeNull();
    expect(problems.join('\n')).toEqual(expect.stringContaining('OTP_AWS_REGION must be an AWS Region name'));
    expect(problems.join('\n')).toEqual(expect.stringContaining('OTP_SMS_TEXT_TRIAL is not set'));
    expect(problems.join('\n')).toEqual(expect.stringContaining('must be set together'));
  });

  it('a mistyped route is refused and keeps the DLT checks', () => {
    const problems = readAwsSmsConfig({ ...ildo, OTP_SMS_ROUTE: 'ild0' }).problems.join('\n');
    expect(problems).toEqual(expect.stringContaining('OTP_SMS_ROUTE must be dlt'));
    expect(problems).toEqual(expect.stringContaining('OTP_DLT_ENTITY_ID is not set'));
  });

  it('sends the text with no sender ID and no DLT parameters, as transactional', async () => {
    const client = fakeClient();
    await new AwsSmsOtpProvider(readAwsSmsConfig(ildo).config!, 'jwt-secret', client).send(PHONE, 'SIGN_IN');
    const input = client.send.mock.calls[0][0].input;
    expect(input).toMatchObject({ DestinationPhoneNumber: PHONE, MessageType: 'TRANSACTIONAL' });
    expect(input.MessageBody).toMatch(/^Your SoftdigitIMS sign-in code is \d{6}\./);
    expect(input.OriginationIdentity).toBeUndefined();
    expect(input.DestinationCountryParameters).toBeUndefined();
  });

  it('on the DLT route the keys may also be left empty together, for a server that sends with its own AWS role', () => {
    const { config: c, problems } = readAwsSmsConfig({ ...full, OTP_AWS_ACCESS_KEY_ID: '', OTP_AWS_SECRET_ACCESS_KEY: '' });
    expect(problems).toEqual([]);
    expect(c).toMatchObject({ route: 'dlt', accessKeyId: null, secretAccessKey: null, senderId: 'SFTDGT' });
  });
});
