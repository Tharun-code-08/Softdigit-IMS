import { BadRequestException, HttpException } from '@nestjs/common';
import { ChannelLinkStatus, LinkTokenStatus, Prisma, WhatsAppDeviceStatus } from '@prisma/client';
import { createHash } from 'crypto';
import { clearSuspensionCache } from '@/common/auth/company-suspension';
import type { RequestUser } from '@/common/types/request-user';
import { LinkService } from './link.service';

const user: RequestUser = {
  id: 'user-1',
  email: 'user@example.com',
  role: 'OWNER' as RequestUser['role'],
  shopId: 'shop-1',
  companyId: 'company-1',
  tenantShopIds: ['shop-1'],
  permissions: [],
};

const PHONE = '919876543210';

function buildPrismaMock() {
  const prisma: Record<string, any> = {
    company: { findUnique: jest.fn().mockResolvedValue({ suspendedAt: null, isActive: true }) },
    whatsAppLinkToken: {
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      findUnique: jest.fn(),
    },
    whatsAppDevice: {
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    userChannelLink: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      upsert: jest.fn(),
    },
    conversation: {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    agentTask: {
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      deleteMany: jest.fn(),
    },
    user: {
      findUnique: jest.fn(),
    },
    shop: {
      findMany: jest.fn().mockResolvedValue([{ id: 'shop-1' }]),
    },
    companyMembership: {
      // An ACTIVE member of their shop's company, with the same role.
      findUnique: jest.fn(async () => { const u = await prisma.user.findUnique.mock.results.at(-1)?.value; return u ? { status: 'ACTIVE', defaultShopId: u.shopId, role: u.role } : null; }), findFirst: jest.fn(async () => { const u = await prisma.user.findUnique.mock.results.at(-1)?.value; return u?.shop?.companyId ? { companyId: u.shop.companyId } : null; }),
    },
  };
  // Array form resolves all ops; callback form runs against the same mock (tx = prisma).
  prisma.$transaction = jest.fn(async (arg: unknown) =>
    typeof arg === 'function' ? (arg as (tx: unknown) => unknown)(prisma) : Promise.all(arg as unknown[]),
  );
  return prisma;
}

function buildService() {
  const prisma = buildPrismaMock();
  const audit = { log: jest.fn().mockResolvedValue(undefined), logTenant: jest.fn().mockResolvedValue(undefined) };
  const mail = { sendPlatformMail: jest.fn().mockResolvedValue({}) };
  const notifications = { create: jest.fn().mockResolvedValue({}) };
  const redis = {
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue('OK'),
    del: jest.fn().mockResolvedValue(1),
    incr: jest.fn().mockResolvedValue(1),
    expire: jest.fn().mockResolvedValue(1),
  };
  const service = new LinkService(
    prisma as never,
    audit as never,
    mail as never,
    notifications as never,
    redis as never,
  );
  return { service, prisma, audit, mail, notifications, redis };
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

describe('LinkService.generateLinkToken', () => {
  it('issues a versioned token whose SHA-256 hash is stored, expiring prior ACTIVE tokens', async () => {
    const { service, prisma, audit } = buildService();

    const result = await service.generateLinkToken(user, '1.2.3.4', 'jest');

    expect(result.token).toMatch(/^V1-[A-HJ-NP-Z2-9]{8}$/);
    expect(result.expiresAt.getTime()).toBeGreaterThan(Date.now());

    expect(prisma.whatsAppLinkToken.updateMany).toHaveBeenCalledWith({
      where: { userId: user.id, status: LinkTokenStatus.ACTIVE },
      data: { status: LinkTokenStatus.EXPIRED },
    });
    const createArgs = prisma.whatsAppLinkToken.create.mock.calls[0][0];
    expect(createArgs.data.userId).toBe(user.id);
    expect(createArgs.data.companyId).toBe(user.companyId);
    expect(createArgs.data.tokenHash).toBe(sha256(result.token));
    expect(createArgs.data.generatedIp).toBe('1.2.3.4');
    expect(audit.logTenant).toHaveBeenCalled();
  });

  it('says which number to message: a WhatsApp link with the message typed in, and its QR', async () => {
    const { service: base, prisma, audit, mail, notifications, redis } = buildService();
    void base;
    const { ConfigService } = await import('@nestjs/config');
    const service = new LinkService(prisma as never, audit as never, mail as never, notifications as never, redis as never, new ConfigService({ WHATSAPP_DISPLAY_NUMBER: '+91 98765 43210' }));
    const result = await service.generateLinkToken(user);
    expect(result.platformNumber).toBe('+91 98765 43210');
    expect(result.waLink).toBe(`https://wa.me/919876543210?text=LINK%20${result.token}`);
    expect(result.qrCodeDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(result.instructions).toContain('+91 98765 43210');
  });

  it('still issues the code when the number cannot be found', async () => {
    const { service } = buildService();
    const result = await service.generateLinkToken(user);
    expect(result).toMatchObject({ platformNumber: null, waLink: null, qrCodeDataUrl: null });
    expect(result.instructions).toContain('Softdigit assistant number');
  });

  it('rate-limits to 5 tokens per hour', async () => {
    const { service, prisma } = buildService();
    prisma.whatsAppLinkToken.count.mockResolvedValue(5);
    await expect(service.generateLinkToken(user)).rejects.toBeInstanceOf(HttpException);
    expect(prisma.whatsAppLinkToken.create).not.toHaveBeenCalled();
  });

  it('rejects users without a company context', async () => {
    const { service } = buildService();
    await expect(service.generateLinkToken({ ...user, companyId: null })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});

describe('LinkService.redeemLinkToken', () => {
  const RAW = 'V1-ABCD2345';

  function activeToken(overrides: Record<string, unknown> = {}) {
    return {
      id: 'token-1',
      userId: user.id,
      companyId: user.companyId,
      tokenHash: sha256(RAW),
      status: LinkTokenStatus.ACTIVE,
      expiresAt: new Date(Date.now() + 60_000),
      linkedPhone: null,
      ...overrides,
    };
  }

  it('links a new device and channel link when the token is valid', async () => {
    const { service, prisma, redis } = buildService();
    prisma.whatsAppLinkToken.findUnique.mockResolvedValue(activeToken());
    const device = { id: 'device-1', userId: user.id, companyId: user.companyId, phoneNumber: PHONE, linkedAt: new Date() };
    prisma.whatsAppDevice.create.mockResolvedValue(device);
    const link = { id: 'link-1', userId: user.id, status: ChannelLinkStatus.ACTIVE, phoneNumber: PHONE };
    prisma.userChannelLink.upsert.mockResolvedValue(link);
    prisma.user.findUnique.mockResolvedValue({ email: 'user@example.com', name: 'U' });

    const result = await service.redeemLinkToken(PHONE, RAW);

    expect(result?.device).toBe(device);
    expect(result?.link).toBe(link);
    expect(prisma.whatsAppLinkToken.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'token-1' },
        data: expect.objectContaining({ status: LinkTokenStatus.USED, linkedPhone: PHONE }),
      }),
    );
    expect(prisma.userChannelLink.upsert.mock.calls[0][0].create.status).toBe(ChannelLinkStatus.ACTIVE);
    expect(redis.del).toHaveBeenCalledWith(`wa:auth:${PHONE}`);
  });

  it('hides previous conversations and invalidates summary memory on same-company reassignment', async () => {
    const { service, prisma } = buildService();
    prisma.whatsAppLinkToken.findUnique.mockResolvedValue(activeToken());
    prisma.whatsAppDevice.create.mockResolvedValue({ id: 'device-1', userId: user.id, companyId: user.companyId, phoneNumber: PHONE, linkedAt: new Date() });
    prisma.userChannelLink.findUnique.mockResolvedValue({ id: 'link-old', userId: 'someone-else', companyId: user.companyId });
    prisma.userChannelLink.upsert.mockResolvedValue({ id: 'link-old' });
    prisma.user.findUnique.mockResolvedValue({ email: 'user@example.com', name: 'U' });

    await service.redeemLinkToken(PHONE, RAW);

    const open = { userChannelLinkId: 'link-old', status: { not: 'CLOSED' } };
    expect(prisma.conversation.updateMany).toHaveBeenCalledWith({
      where: { userChannelLinkId: 'link-old', deletedAt: null },
      data: {
        deletedAt: expect.any(Date),
        title: null,
        status: 'CLOSED',
        summary: null,
        summaryProvenance: Prisma.DbNull,
        summaryVersion: { increment: 1 },
      },
    });
    expect(prisma.agentTask.updateMany).toHaveBeenCalledWith({
      where: { status: { in: ['DRAFT', 'WAITING_APPROVAL'] }, conversation: open },
      data: { status: 'CANCELLED' },
    });
    expect(prisma.agentTask.deleteMany).not.toHaveBeenCalled();
  });

  it('preserves conversation cleanup when reassignment crosses companies', async () => {
    const { service, prisma } = buildService();
    prisma.whatsAppLinkToken.findUnique.mockResolvedValue(activeToken());
    prisma.whatsAppDevice.create.mockResolvedValue({ id: 'device-1', userId: user.id, companyId: user.companyId, phoneNumber: PHONE, linkedAt: new Date() });
    prisma.userChannelLink.findUnique.mockResolvedValue({ id: 'link-old', userId: 'someone-else', companyId: 'company-2' });
    prisma.userChannelLink.upsert.mockResolvedValue({ id: 'link-old' });
    prisma.user.findUnique.mockResolvedValue({ email: 'user@example.com', name: 'U' });

    await service.redeemLinkToken(PHONE, RAW);

    expect(prisma.conversation.updateMany).toHaveBeenCalledWith({
      where: { userChannelLinkId: 'link-old', deletedAt: null },
      data: expect.objectContaining({
        deletedAt: expect.any(Date),
        status: 'CLOSED',
        summaryVersion: { increment: 1 },
      }),
    });
    expect(prisma.agentTask.updateMany).toHaveBeenCalledWith({
      where: {
        status: { in: ['DRAFT', 'WAITING_APPROVAL'] },
        conversation: { userChannelLinkId: 'link-old', status: { not: 'CLOSED' } },
      },
      data: { status: 'CANCELLED' },
    });
  });

  it('keeps the conversation when the same user re-links their number', async () => {
    const { service, prisma } = buildService();
    prisma.whatsAppLinkToken.findUnique.mockResolvedValue(activeToken());
    prisma.whatsAppDevice.create.mockResolvedValue({ id: 'device-1', userId: user.id, companyId: user.companyId, phoneNumber: PHONE, linkedAt: new Date() });
    prisma.userChannelLink.findUnique.mockResolvedValue({ id: 'link-1', userId: user.id, companyId: user.companyId });
    prisma.userChannelLink.upsert.mockResolvedValue({ id: 'link-1' });
    prisma.user.findUnique.mockResolvedValue({ email: 'user@example.com', name: 'U' });

    await service.redeemLinkToken(PHONE, RAW);

    expect(prisma.conversation.updateMany).not.toHaveBeenCalled();
  });

  it('accepts the bare token without the V1- prefix', async () => {
    const { service, prisma } = buildService();
    prisma.whatsAppLinkToken.findUnique.mockResolvedValue(activeToken());
    prisma.whatsAppDevice.create.mockResolvedValue({ id: 'device-1', userId: user.id, companyId: user.companyId, phoneNumber: PHONE, linkedAt: new Date() });
    prisma.userChannelLink.upsert.mockResolvedValue({ id: 'link-1' });
    prisma.user.findUnique.mockResolvedValue({ email: 'user@example.com', name: 'U' });

    const result = await service.redeemLinkToken(PHONE, 'ABCD2345');
    expect(result).not.toBeNull();
    expect(prisma.whatsAppLinkToken.findUnique).toHaveBeenCalledWith({ where: { tokenHash: sha256(RAW) } });
  });

  it('returns null for an unknown token', async () => {
    const { service, prisma } = buildService();
    prisma.whatsAppLinkToken.findUnique.mockResolvedValue(null);
    await expect(service.redeemLinkToken(PHONE, 'V1-WRONGTOK')).resolves.toBeNull();
    expect(prisma.whatsAppDevice.create).not.toHaveBeenCalled();
  });

  it('shuts out a phone flooding LINK tries, before any token is read', async () => {
    const { service, redis, prisma } = buildService();
    redis.incr.mockResolvedValue(11);
    await expect(service.redeemLinkToken(PHONE, RAW)).resolves.toBeNull();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('expires the try counter on the first attempt of the hour', async () => {
    const { service, redis } = buildService();
    await service.redeemLinkToken(PHONE, RAW);
    expect(redis.expire).toHaveBeenCalledWith(expect.stringContaining(PHONE), 3_600);
  });

  it('lets a real user through when Redis is down', async () => {
    const { service, redis, prisma } = buildService();
    redis.incr.mockRejectedValue(new Error('redis down'));
    prisma.whatsAppLinkToken.findUnique.mockResolvedValue(activeToken());
    prisma.whatsAppDevice.create.mockResolvedValue({ id: 'device-1', userId: user.id, companyId: user.companyId, phoneNumber: PHONE, linkedAt: new Date() });
    prisma.userChannelLink.upsert.mockResolvedValue({ id: 'link-1', userId: user.id, status: ChannelLinkStatus.ACTIVE, phoneNumber: PHONE });
    prisma.user.findUnique.mockResolvedValue({ email: 'user@example.com', name: 'U' });
    const result = await service.redeemLinkToken(PHONE, RAW);
    expect(result?.device.id).toBe('device-1');
  });

  it('returns null and expires the token when past its TTL', async () => {
    const { service, prisma } = buildService();
    prisma.whatsAppLinkToken.findUnique.mockResolvedValue(
      activeToken({ expiresAt: new Date(Date.now() - 1_000) }),
    );
    await expect(service.redeemLinkToken(PHONE, RAW)).resolves.toBeNull();
    expect(prisma.whatsAppLinkToken.update).toHaveBeenCalledWith({
      where: { id: 'token-1' },
      data: { status: LinkTokenStatus.EXPIRED },
    });
    expect(prisma.whatsAppDevice.create).not.toHaveBeenCalled();
  });

  it('rejects a phone actively owned by another user', async () => {
    const { service, prisma } = buildService();
    prisma.whatsAppLinkToken.findUnique.mockResolvedValue(activeToken());
    prisma.whatsAppDevice.findUnique.mockResolvedValue({
      id: 'device-x',
      userId: 'someone-else',
      status: WhatsAppDeviceStatus.ACTIVE,
    });
    await expect(service.redeemLinkToken(PHONE, RAW)).resolves.toBeNull();
    expect(prisma.whatsAppLinkToken.update).not.toHaveBeenCalled();
  });

  it('is idempotent for a duplicate redelivery of a consumed token', async () => {
    const { service, prisma } = buildService();
    prisma.whatsAppLinkToken.findUnique.mockResolvedValue(
      activeToken({ status: LinkTokenStatus.USED, linkedPhone: PHONE }),
    );
    const device = { id: 'device-1', userId: user.id, companyId: user.companyId, phoneNumber: PHONE, status: WhatsAppDeviceStatus.ACTIVE };
    prisma.whatsAppDevice.findUnique.mockResolvedValue(device);
    const link = { id: 'link-1', status: ChannelLinkStatus.ACTIVE };
    prisma.userChannelLink.findUnique.mockResolvedValue(link);

    const result = await service.redeemLinkToken(PHONE, RAW);
    expect(result?.device).toBe(device);
    // No second device row and no second notification for a redelivery.
    expect(prisma.whatsAppDevice.create).not.toHaveBeenCalled();
  });

  it('enforces the max-5-active-devices cap', async () => {
    const { service, prisma } = buildService();
    prisma.whatsAppLinkToken.findUnique.mockResolvedValue(activeToken());
    prisma.whatsAppDevice.count.mockResolvedValue(5);
    await expect(service.redeemLinkToken(PHONE, RAW)).resolves.toBeNull();
    expect(prisma.whatsAppDevice.create).not.toHaveBeenCalled();
  });
});

describe('LinkService.revokeDevice', () => {
  it('revokes the device and its channel link, and drops the auth cache', async () => {
    const { service, prisma, redis } = buildService();
    prisma.whatsAppDevice.findFirst.mockResolvedValue({
      id: 'device-1',
      userId: user.id,
      phoneNumber: PHONE,
      status: WhatsAppDeviceStatus.ACTIVE,
    });

    await expect(service.revokeDevice(user, 'device-1')).resolves.toEqual({ revoked: true });
    expect(prisma.whatsAppDevice.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: WhatsAppDeviceStatus.REVOKED, revokedById: user.id }),
      }),
    );
    expect(prisma.userChannelLink.updateMany).toHaveBeenCalled();
    expect(redis.del).toHaveBeenCalledWith(`wa:auth:${PHONE}`);
  });
});

describe('LinkService.buildRequestUser', () => {
  const link = {
    id: 'link-1',
    userId: user.id,
    companyId: user.companyId,
    phoneNumber: PHONE,
  } as never;

  it('serves from the Redis cache when present', async () => {
    const { service, prisma, redis } = buildService();
    redis.get.mockResolvedValue(JSON.stringify({ id: user.id, email: user.email }));
    const result = await service.buildRequestUser(link);
    expect(result?.id).toBe(user.id);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('loads from the DB on a cache miss and populates the cache', async () => {
    const { service, prisma, redis } = buildService();
    prisma.user.findUnique.mockResolvedValue({
      id: user.id,
      email: user.email,
      isActive: true,
      deletedAt: null,
      shopId: 'shop-1',
      role: { name: 'OWNER', permissions: [] },
      shop: { companyId: 'company-1' },
    });
    const result = await service.buildRequestUser(link);
    expect(result?.companyId).toBe('company-1');
    expect(redis.set).toHaveBeenCalledWith(
      `wa:auth:${PHONE}`,
      expect.any(String),
      'EX',
      300,
    );
  });

  it('refuses a number whose workspace is closed, even with the person still cached', async () => {
    const { service, prisma, redis } = buildService();
    redis.get.mockResolvedValue(JSON.stringify({ id: user.id, email: user.email }));
    prisma.company.findUnique.mockResolvedValue({ suspendedAt: new Date(), isActive: true });
    // The answer is cached per company id: one of its own, cleared either side.
    clearSuspensionCache('company-closed');
    await expect(service.buildRequestUser({ ...(link as object), companyId: 'company-closed' } as never)).resolves.toBeNull();
    clearSuspensionCache('company-closed');
    expect(redis.get).not.toHaveBeenCalled();
  });

  it('returns null for a deactivated account', async () => {
    const { service, prisma } = buildService();
    prisma.user.findUnique.mockResolvedValue({ id: user.id, isActive: false, deletedAt: null });
    await expect(service.buildRequestUser(link)).resolves.toBeNull();
  });

  it('resolves the person in the company the number is linked to, not their last-used company', async () => {
    const { service, prisma } = buildService();
    prisma.user.findUnique.mockResolvedValue({ id: user.id, email: user.email, isActive: true, deletedAt: null, shopId: 'shop-1', role: { name: 'OWNER', permissions: [] }, shop: { companyId: 'company-1' } });
    await service.buildRequestUser(link);
    expect(prisma.companyMembership.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { userId_companyId: { userId: user.id, companyId: 'company-1' } } }));
    // The "last used company" lookup is never needed: the link already says which company.
    expect(prisma.companyMembership.findFirst).not.toHaveBeenCalled();
  });

  it('refuses a staff login, and never caches it', async () => {
    const { service, prisma, redis } = buildService();
    prisma.user.findUnique.mockResolvedValue({ id: user.id, email: user.email, isActive: true, deletedAt: null, shopId: 'shop-1', role: { name: 'OWNER', permissions: [] }, shop: { companyId: 'company-1' } });
    const membership = await prisma.companyMembership.findUnique({ where: { userId_companyId: { userId: user.id, companyId: 'company-1' } } });
    prisma.companyMembership.findUnique.mockResolvedValueOnce({ ...membership, role: { name: 'STAFF', permissions: [] } });
    await expect(service.buildRequestUser(link)).resolves.toBeNull();
    expect(redis.set).not.toHaveBeenCalled();
  });

  it('refuses a number whose person is no longer a member of the linked company', async () => {
    const { service, prisma } = buildService();
    prisma.user.findUnique.mockResolvedValue({ id: user.id, email: user.email, isActive: true, deletedAt: null, shopId: 'shop-1', role: { name: 'OWNER', permissions: [] }, shop: { companyId: 'company-1' } });
    prisma.companyMembership.findUnique.mockResolvedValueOnce(null);
    await expect(service.buildRequestUser({ ...(link as object), companyId: 'company-2' } as never)).resolves.toBeNull();
  });
});
