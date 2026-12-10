import { AwsSesIdentityClient, SesIdentityAlreadyExistsError } from './ses-identity.client';

const send = jest.fn();
jest.mock('@aws-sdk/client-sesv2', () => {
  const command = (name: string) => class { readonly name = name; constructor(readonly input: Record<string, unknown>) {} };
  return {
    SESv2Client: jest.fn(() => ({ send })),
    CreateEmailIdentityCommand: command('Create'),
    GetEmailIdentityCommand: command('Get'),
    DeleteEmailIdentityCommand: command('Delete'),
    PutEmailIdentityMailFromAttributesCommand: command('MailFrom'),
  };
});

const aws = (name: string) => Object.assign(new Error(name), { name });
const client = (env: Record<string, string> = { SES_REGION: 'ap-south-1' }) => new AwsSesIdentityClient({ get: (k: string) => env[k] } as any);
const sentCommand = (n = 0) => send.mock.calls[n][0] as { name: string; input: Record<string, unknown> };

beforeEach(() => send.mockReset());

describe('AwsSesIdentityClient', () => {
  it('reads the region from SES_REGION, then AWS_REGION', () => {
    expect(client({ SES_REGION: 'ap-south-1' }).region()).toBe('ap-south-1');
    expect(client({ AWS_REGION: 'us-east-1' }).region()).toBe('us-east-1');
  });

  it('will not call the provider without a region', async () => {
    const saved = { SES_REGION: process.env.SES_REGION, AWS_REGION: process.env.AWS_REGION, AWS_DEFAULT_REGION: process.env.AWS_DEFAULT_REGION };
    delete process.env.SES_REGION; delete process.env.AWS_REGION; delete process.env.AWS_DEFAULT_REGION;
    try {
      await expect(client({}).create('acme.in')).rejects.toThrow(/SES_REGION/);
    } finally {
      for (const [k, v] of Object.entries(saved)) if (v !== undefined) process.env[k] = v;
    }
  });

  it('creates a domain identity with its own 2048-bit DKIM key and the workspace configuration set', async () => {
    send.mockResolvedValue({ VerifiedForSendingStatus: false, DkimAttributes: { Status: 'PENDING', Tokens: ['a', 'b', 'c'], SigningHostedZone: 'dkim.ap-south-1.amazonses.com.' } });
    const state = await client().create('acme.in', 'softdigit-business');
    expect(sentCommand()).toMatchObject({
      name: 'Create',
      input: { EmailIdentity: 'acme.in', DkimSigningAttributes: { NextSigningKeyLength: 'RSA_2048_BIT' }, ConfigurationSetName: 'softdigit-business' },
    });
    // The zone the provider names, as a host name, is what the DKIM records point at.
    expect(state).toEqual({ verifiedForSending: false, dkimStatus: 'PENDING', dkimTokens: ['a', 'b', 'c'], dkimHostedZone: 'dkim.ap-south-1.amazonses.com', mailFromDomain: null, mailFromStatus: null });
  });

  it('leaves the configuration set out when there is none', async () => {
    send.mockResolvedValue({ DkimAttributes: { Tokens: [] } });
    await client().create('acme.in');
    expect(sentCommand().input).not.toHaveProperty('ConfigurationSetName');
  });

  it('says so, in its own words, when the provider already has the identity', async () => {
    send.mockRejectedValue(aws('AlreadyExistsException'));
    await expect(client().create('acme.in')).rejects.toBeInstanceOf(SesIdentityAlreadyExistsError);
    send.mockRejectedValue(aws('AccessDeniedException'));
    await expect(client().create('acme.in')).rejects.toThrow('AccessDeniedException');
  });

  it('describes an identity, and returns null for one the provider does not have', async () => {
    send.mockResolvedValue({
      VerifiedForSendingStatus: true,
      DkimAttributes: { Status: 'SUCCESS', Tokens: ['a'] },
      MailFromAttributes: { MailFromDomain: 'bounce.acme.in', MailFromDomainStatus: 'SUCCESS' },
    });
    await expect(client().get('acme.in')).resolves.toEqual({ verifiedForSending: true, dkimStatus: 'SUCCESS', dkimTokens: ['a'], dkimHostedZone: null, mailFromDomain: 'bounce.acme.in', mailFromStatus: 'SUCCESS' });
    send.mockRejectedValue(aws('NotFoundException'));
    await expect(client().get('acme.in')).resolves.toBeNull();
    send.mockRejectedValue(aws('TooManyRequestsException'));
    await expect(client().get('acme.in')).rejects.toThrow('TooManyRequestsException');
  });

  it('keeps sending from the provider\'s own bounce domain until the MAIL FROM records exist', async () => {
    send.mockResolvedValue({});
    await client().setMailFrom('acme.in', 'bounce.acme.in');
    expect(sentCommand()).toMatchObject({ name: 'MailFrom', input: { EmailIdentity: 'acme.in', MailFromDomain: 'bounce.acme.in', BehaviorOnMxFailure: 'USE_DEFAULT_VALUE' } });
  });

  it('treats removing an identity that is already gone as done', async () => {
    send.mockRejectedValue(aws('NotFoundException'));
    await expect(client().delete('acme.in')).resolves.toBeUndefined();
    send.mockRejectedValue(aws('AccessDeniedException'));
    await expect(client().delete('acme.in')).rejects.toThrow('AccessDeniedException');
  });
});
