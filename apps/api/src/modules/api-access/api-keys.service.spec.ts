import { BadRequestException, ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { apiKeyFromHeaders, generateApiKey, hashApiKey, looksLikeApiKey } from './api-key-format';
import { API_KEY_LIMIT, ApiKeysService, grantablePermissions } from './api-keys.service';

const owner: RequestUser = { id: 'u1', email: 'o@x', role: RoleName.ADMIN, shopId: 's1', companyId: 'co', tenantShopIds: ['s1'], permissions: ['product:read', 'product:write', 'supplier:read', 'api:manage', 'user:manage'] };

describe('API key format', () => {
  it('makes keys with a visible prefix, stored only as their hash', () => {
    const { key, prefix, hash } = generateApiKey();
    expect(key).toMatch(/^sdk_[A-Za-z0-9_-]{8}_[A-Za-z0-9_-]{43}$/);
    expect(key.startsWith(prefix)).toBe(true);
    expect(hash).toBe(hashApiKey(key));
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(looksLikeApiKey(key)).toBe(true);
    expect(looksLikeApiKey('sdk_short')).toBe(false);
    expect(generateApiKey().key).not.toBe(key);
  });

  it('reads the key from X-Api-Key or a bearer token starting sdk_, leaving JWTs alone', () => {
    expect(apiKeyFromHeaders({ 'x-api-key': ' sdk_abc ' })).toBe('sdk_abc');
    expect(apiKeyFromHeaders({ authorization: 'Bearer sdk_abc' })).toBe('sdk_abc');
    expect(apiKeyFromHeaders({ authorization: 'Bearer eyJhbGciOi.x.y' })).toBeNull();
    expect(apiKeyFromHeaders({})).toBeNull();
    expect(apiKeyFromHeaders(undefined)).toBeNull();
  });
});

describe('grantablePermissions', () => {
  it('offers what the person holds, never the privileged ones', () => {
    expect(grantablePermissions(owner, ['product:read', 'product:write', 'supplier:write', 'api:manage', 'user:manage'])).toEqual(['product:read', 'product:write']);
    expect(grantablePermissions({ permissions: ['*'] }, ['product:read', 'audit_log:read'])).toEqual(['product:read']);
  });
});

function setup(opts: { active?: number } = {}) {
  const prisma = {
    apiKey: {
      count: jest.fn().mockResolvedValue(opts.active ?? 0),
      create: jest.fn().mockImplementation(({ data }) =>
        Promise.resolve({ id: 'k1', name: data.name, prefix: data.prefix, permissions: data.permissions, createdAt: new Date(), expiresAt: data.expiresAt, lastUsedAt: null, lastUsedIp: null, revokedAt: null, createdBy: { id: 'u1', name: 'Owner', email: 'o@x' }, revokedBy: null }),
      ),
      findUnique: jest.fn(),
    },
  };
  const audit = { logRequired: jest.fn().mockResolvedValue(undefined) };
  const modules = { isEnabled: jest.fn().mockResolvedValue(true) };
  return { prisma, audit, modules, service: new ApiKeysService(prisma as never, audit as never, modules as never) };
}

describe('ApiKeysService.create', () => {
  it('stores the hash, returns the key once, and audits it', async () => {
    const { service, prisma, audit } = setup();
    const created = await service.create(owner, { name: ' Sync ', permissions: ['product:write', 'product:read', 'product:read'] });
    expect(created.key.startsWith(created.prefix)).toBe(true);
    const data = prisma.apiKey.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ companyId: 'co', name: 'Sync', permissions: ['product:read', 'product:write'], createdById: 'u1', keyHash: hashApiKey(created.key) });
    expect(JSON.stringify(data)).not.toContain(created.key);
    expect(audit.logRequired).toHaveBeenCalledWith(expect.objectContaining({ action: 'API_KEY_CREATED', entityId: 'k1' }));
    expect(JSON.stringify(audit.logRequired.mock.calls)).not.toContain(created.key);
  });

  it('emails the creator a security alert naming the key', async () => {
    const base = setup();
    const notify = jest.fn().mockResolvedValue(undefined);
    const service = new ApiKeysService(base.prisma as never, base.audit as never, base.modules as never, { notify } as never);
    await service.create(owner, { name: 'Tally sync', permissions: ['product:read'] });
    expect(notify).toHaveBeenCalledWith('u1', 'api_key_created', {}, { apiKeyName: 'Tally sync' });
  });

  it('refuses unknown, privileged and unheld permissions, bad expiries, keys making keys, and the limit', async () => {
    const { service } = setup();
    await expect(service.create(owner, { name: 'x', permissions: [] })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.create(owner, { name: 'x', permissions: ['product:fly'] })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.create(owner, { name: 'x', permissions: ['user:manage'] })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.create(owner, { name: 'x', permissions: ['accounting:post'] })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.create(owner, { name: 'x', permissions: ['product:read'], expiresAt: '2000-01-01' })).rejects.toThrow('future');
    await expect(service.create(owner, { name: 'x', permissions: ['product:read'], expiresAt: new Date(Date.now() + 800 * 86_400_000).toISOString() })).rejects.toThrow('at most');
    await expect(service.create({ ...owner, apiKeyId: 'k0' }, { name: 'x', permissions: ['product:read'] })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(setup({ active: API_KEY_LIMIT }).service.create(owner, { name: 'x', permissions: ['product:read'] })).rejects.toThrow('at most');
  });
});

describe('ApiKeysService.authenticate', () => {
  it('refuses malformed keys and support sessions before any lookup', async () => {
    const { service, prisma } = setup();
    await expect(service.authenticate('sdk_bad', {})).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(service.authenticate(generateApiKey().key, { headers: { 'x-support-session-id': 'x' } })).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.apiKey.findUnique).not.toHaveBeenCalled();
  });

  it('refuses an unknown, revoked or expired key, or one whose module is off', async () => {
    const { service, prisma, modules } = setup();
    const { key } = generateApiKey();
    const base = { id: 'k1', companyId: 'co', permissions: ['product:read'], expiresAt: null, revokedAt: null, lastUsedAt: new Date(), createdBy: { id: 'u1', email: 'o@x', isActive: true, onboardingRequired: false, role: { name: RoleName.ADMIN } } };
    prisma.apiKey.findUnique.mockResolvedValueOnce(null);
    await expect(service.authenticate(key, {})).rejects.toBeInstanceOf(UnauthorizedException);
    prisma.apiKey.findUnique.mockResolvedValueOnce({ ...base, revokedAt: new Date() });
    await expect(service.authenticate(key, {})).rejects.toBeInstanceOf(UnauthorizedException);
    prisma.apiKey.findUnique.mockResolvedValueOnce({ ...base, expiresAt: new Date(Date.now() - 1000) });
    await expect(service.authenticate(key, {})).rejects.toBeInstanceOf(UnauthorizedException);
    prisma.apiKey.findUnique.mockResolvedValueOnce({ ...base, createdBy: { ...base.createdBy, isActive: false } });
    await expect(service.authenticate(key, {})).rejects.toBeInstanceOf(UnauthorizedException);
    modules.isEnabled.mockResolvedValueOnce(false);
    prisma.apiKey.findUnique.mockResolvedValueOnce(base);
    await expect(service.authenticate(key, {})).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.apiKey.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { keyHash: hashApiKey(key) } }));
  });
});
