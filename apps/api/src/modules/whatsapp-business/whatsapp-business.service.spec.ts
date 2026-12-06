import { BadGatewayException, ConflictException, ForbiddenException } from '@nestjs/common';
import { ChannelAccountStatus, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { decryptSecret } from '../../common/crypto/secret-cipher';
import type { RequestUser } from '../../common/types/request-user';
import { MetaGraphError } from './meta-graph.client';
import { WhatsAppBusinessService } from './whatsapp-business.service';

const COMPANY = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const user = { id: 'user-1', companyId: COMPANY, role: 'OWNER', email: 'owner@example.com' } as unknown as RequestUser;
const dto = { code: 'one-time-code-123', wabaId: '1000001', phoneNumberId: '2000002', mode: 'CLOUD' as const };

function setup(options: { plan?: SubscriptionPlan; owner?: { id: string; companyId: string | null; status: ChannelAccountStatus } | null } = {}) {
  const saved = (data: Record<string, unknown>) => ({ id: 'acct-1', createdAt: new Date(), updatedAt: new Date(), ...data });
  const prisma = {
    company: {
      findUnique: jest.fn().mockResolvedValue({
        subscriptionPlan: options.plan ?? SubscriptionPlan.PRO,
        subscriptionStatus: SubscriptionStatus.ACTIVE,
        trialEndsAt: null,
        subscriptionEndsAt: null,
      }),
    },
    channelAccount: {
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn().mockResolvedValue(options.owner ?? null),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      create: jest.fn(({ data }) => Promise.resolve(saved(data))),
      update: jest.fn(({ data }) => Promise.resolve(saved(data))),
    },
    whatsAppDocumentSettings: {
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn().mockResolvedValue({}),
    },
  };
  const graph = {
    isConfigured: jest.fn().mockReturnValue(true),
    appId: jest.fn().mockReturnValue('999'),
    signupConfigId: jest.fn().mockReturnValue('888'),
    exchangeCode: jest.fn().mockResolvedValue('business-token'),
    inspectToken: jest.fn().mockResolvedValue({ isValid: true, appId: '999', wabaIds: ['1000001'], scopes: [] }),
    listPhoneNumbers: jest.fn().mockResolvedValue([{ id: '2000002', displayPhoneNumber: '+91 98765 43210', verifiedName: 'Ram Stores' }]),
    subscribeApp: jest.fn().mockResolvedValue(undefined),
    unsubscribeApp: jest.fn().mockResolvedValue(undefined),
    registerNumber: jest.fn().mockResolvedValue(undefined),
  };
  const audit = { logTenant: jest.fn().mockResolvedValue(undefined) };
  const templates = { ensure: jest.fn().mockResolvedValue({ status: 'PENDING' }), list: jest.fn().mockResolvedValue([]) };
  const service = new WhatsAppBusinessService(prisma as never, graph as never, audit as never, templates as never);
  return { service, prisma, graph, audit, templates };
}

beforeAll(() => {
  process.env.SMTP_CREDENTIALS_KEY = 'test-credentials-key-for-whatsapp';
});

describe('WhatsAppBusinessService.connect', () => {
  it('exchanges the code, checks the account with Meta, registers the number and stores the token encrypted', async () => {
    const { service, prisma, graph, audit } = setup();
    const result = await service.connect(user, dto);

    expect(graph.exchangeCode).toHaveBeenCalledWith('one-time-code-123');
    expect(graph.subscribeApp).toHaveBeenCalledWith('1000001', 'business-token');
    expect(graph.registerNumber).toHaveBeenCalledWith('2000002', 'business-token', expect.stringMatching(/^\d{6}$/));
    const data = prisma.channelAccount.create.mock.calls[0][0].data;
    expect(data.companyId).toBe(COMPANY);
    expect(data.accessToken).not.toContain('business-token');
    expect(decryptSecret(data.accessToken, process.env.SMTP_CREDENTIALS_KEY!)).toBe('business-token');
    expect(result).toMatchObject({ displayPhone: '+91 98765 43210', verifiedName: 'Ram Stores', mode: 'CLOUD', lastError: null });
    expect(JSON.stringify(result)).not.toContain('business-token');
    expect(audit.logTenant).toHaveBeenCalled();
  });

  it('does not register a number that stays in the WhatsApp Business app', async () => {
    const { service, graph } = setup();
    await service.connect(user, { ...dto, mode: 'COEXISTENCE' });
    expect(graph.registerNumber).not.toHaveBeenCalled();
  });

  it('refuses a business account the token was not granted for', async () => {
    const { service, graph, prisma } = setup();
    graph.inspectToken.mockResolvedValue({ isValid: true, appId: '999', wabaIds: ['5555555'], scopes: [] });
    await expect(service.connect(user, dto)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.channelAccount.create).not.toHaveBeenCalled();
  });

  it('refuses a token issued to another app', async () => {
    const { service, graph } = setup();
    graph.inspectToken.mockResolvedValue({ isValid: true, appId: '123', wabaIds: ['1000001'], scopes: [] });
    await expect(service.connect(user, dto)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses a number that is not in the shared account', async () => {
    const { service, graph } = setup();
    graph.listPhoneNumbers.mockResolvedValue([{ id: '3000003', displayPhoneNumber: '', verifiedName: null }]);
    await expect(service.connect(user, dto)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses on a trial', async () => {
    const { service, graph } = setup({ plan: SubscriptionPlan.TRIAL });
    await expect(service.connect(user, dto)).rejects.toBeInstanceOf(ForbiddenException);
    expect(graph.exchangeCode).not.toHaveBeenCalled();
  });

  it('refuses a number another workspace has connected, and the platform number', async () => {
    const taken = setup({ owner: { id: 'acct-9', companyId: OTHER, status: ChannelAccountStatus.ACTIVE } });
    await expect(taken.service.connect(user, dto)).rejects.toBeInstanceOf(ConflictException);
    const platform = setup({ owner: { id: 'acct-0', companyId: null, status: ChannelAccountStatus.ACTIVE } });
    await expect(platform.service.connect(user, dto)).rejects.toBeInstanceOf(ConflictException);
    expect(taken.graph.subscribeApp).not.toHaveBeenCalled();
  });

  it('takes over a number another workspace disconnected', async () => {
    const { service, prisma } = setup({ owner: { id: 'acct-9', companyId: OTHER, status: ChannelAccountStatus.DISABLED } });
    await service.connect(user, dto);
    expect(prisma.channelAccount.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'acct-9' } }));
  });

  it('keeps the connection but reports a failed registration', async () => {
    const { service, graph } = setup();
    graph.registerNumber.mockRejectedValue(new MetaGraphError('Two-step verification PIN mismatch', 400));
    const result = await service.connect(user, dto);
    expect(result.lastError).toContain('Two-step verification PIN mismatch');
  });

  it('turns a Meta failure into a clear error', async () => {
    const { service, graph } = setup();
    graph.exchangeCode.mockRejectedValue(new MetaGraphError('Code expired', 400));
    await expect(service.connect(user, dto)).rejects.toBeInstanceOf(BadGatewayException);
  });
});

describe('WhatsAppBusinessService documents and credentials', () => {
  it('stores chosen kinds in a fixed order without repeats', async () => {
    const { service, prisma } = setup();
    const result = await service.updateDocuments(user, { documentKinds: ['payment', 'invoice', 'payment'] });
    expect(result.documentKinds).toEqual(['invoice', 'payment']);
    expect(prisma.whatsAppDocumentSettings.upsert).toHaveBeenCalled();
  });

  it('gives credentials only for a chosen kind with a connected number', async () => {
    const { service, prisma } = setup();
    const { encryptSecret } = await import('../../common/crypto/secret-cipher');
    prisma.whatsAppDocumentSettings.findUnique.mockResolvedValue({ documentKinds: ['payment'] });
    prisma.channelAccount.findFirst.mockResolvedValue({
      id: 'acct-1',
      businessAccountId: '1000001',
      phoneNumberId: '2000002',
      accessToken: encryptSecret('business-token', process.env.SMTP_CREDENTIALS_KEY!),
    });
    await expect(service.credentialsFor(COMPANY, 'payment')).resolves.toMatchObject({ phoneNumberId: '2000002', accessToken: 'business-token' });
    await expect(service.credentialsFor(COMPANY, 'invoice')).resolves.toBeNull();
  });

  it('shows the Meta popup values only when signup is configured', async () => {
    const configured = setup();
    await expect(configured.service.overview(user)).resolves.toMatchObject({ available: true, appId: '999', configId: '888', planAllowed: true });
    const off = setup();
    off.graph.isConfigured.mockReturnValue(false);
    await expect(off.service.overview(user)).resolves.toMatchObject({ available: false, appId: null, configId: null });
  });
});
