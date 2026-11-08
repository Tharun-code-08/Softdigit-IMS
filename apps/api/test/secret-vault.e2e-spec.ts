import { randomBytes } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import { OutboxService } from '../src/common/event-platform/outbox.service';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { SecretVaultService } from '../src/modules/secret-vault/secret-vault.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData, type WorkflowContext } from './helpers/workflow-fixture';
import { settleRelay } from './helpers/relay';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';

/**
 * Tenant secret vault (E17, #195): write-only credentials, envelope-encrypted
 * at rest, isolated per tenant, audited on every write and use, and the only
 * way a workflow webhook can carry a credential.
 */
describe('Tenant secret vault (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;
  const saved = { allowlist: process.env.PLATFORM_ADMIN_EMAILS, keys: process.env.SECRET_VAULT_KEYS, active: process.env.SECRET_VAULT_ACTIVE_KEY };
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
    process.env.SECRET_VAULT_KEYS = `e2e1:${randomBytes(32).toString('base64')}`;
    process.env.SECRET_VAULT_ACTIVE_KEY = 'e2e1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    adminToken = (await login(app)).accessToken;
  });

  afterAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = saved.allowlist;
    process.env.SECRET_VAULT_KEYS = saved.keys;
    process.env.SECRET_VAULT_ACTIVE_KEY = saved.active;
    await app.close();
  });

  const asTenant = <T>(companyId: string, fn: () => Promise<T>) =>
    TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
  const audits = (companyId: string) =>
    TenantContext.runWithSystemAccess(() =>
      prisma.auditLog.findMany({ where: { companyId, entityType: 'TenantSecret' }, orderBy: { createdAt: 'asc' }, select: { action: true, newValues: true } }),
    );

  it('stores a credential write-only, encrypted at rest, rotates it, and audits each write', async () => {
    if (!E2E_DB_ENABLED) return;
    const t = await seedWorkflowMasterData(app);
    const api = authed(app, t.token);
    const created = unwrap<Record<string, unknown>>((await api.put('/api/v1/integrations/secrets/ERP_TOKEN').send({ value: 'sk_live_s3cret' }).expect(200)).body);
    expect(created).toMatchObject({ name: 'ERP_TOKEN', version: 1 });
    expect(JSON.stringify(created)).not.toContain('sk_live_s3cret');

    const row = await asTenant(t.companyId, () => prisma.tenantSecret.findFirstOrThrow({ where: { name: 'ERP_TOKEN' } }));
    expect(JSON.stringify(row)).not.toContain('sk_live_s3cret');
    expect(row.kekId).toBe('e2e1');

    await api.put('/api/v1/integrations/secrets/ERP_TOKEN').send({ value: 'sk_live_rotated' }).expect(200);
    const list = unwrap<Array<Record<string, unknown>>>((await api.get('/api/v1/integrations/secrets').expect(200)).body);
    expect(list).toEqual([expect.objectContaining({ name: 'ERP_TOKEN', version: 2 })]);
    expect(JSON.stringify(list)).not.toMatch(/sk_live|ciphertext|wrappedKey/);

    // The server can still use it; the use is audited with its purpose.
    const value = await asTenant(t.companyId, () => app.get(SecretVaultService).reveal('ERP_TOKEN', 'e2e check'));
    expect(value).toBe('sk_live_rotated');
    expect((await audits(t.companyId)).map((a) => a.action)).toEqual(['SECRET_CREATED', 'SECRET_ROTATED', 'SECRET_ACCESSED']);
    expect(JSON.stringify(await audits(t.companyId))).not.toContain('sk_live');

    await api.delete('/api/v1/integrations/secrets/ERP_TOKEN').expect(204);
    expect(unwrap<unknown[]>((await api.get('/api/v1/integrations/secrets').expect(200)).body)).toEqual([]);
    expect((await audits(t.companyId)).at(-1)?.action).toBe('SECRET_DELETED');

    await api.put('/api/v1/integrations/secrets/9bad name').send({ value: 'x' }).expect(400);
    await api.put('/api/v1/integrations/secrets/EMPTY').send({ value: '' }).expect(400);
  });

  it('keeps tenants apart, and requires api:manage', async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    await authed(app, a.token).put('/api/v1/integrations/secrets/SHARED').send({ value: 'a-value' }).expect(200);
    await authed(app, b.token).put('/api/v1/integrations/secrets/SHARED').send({ value: 'b-value' }).expect(200);
    expect(await asTenant(a.companyId, () => app.get(SecretVaultService).reveal('SHARED', 'e2e'))).toBe('a-value');
    expect(await asTenant(b.companyId, () => app.get(SecretVaultService).reveal('SHARED', 'e2e'))).toBe('b-value');
    // B's context cannot see A's row, even by its company id.
    expect(await asTenant(b.companyId, () => prisma.tenantSecret.count({ where: { companyId: a.companyId } }))).toBe(0);
    // A's sealed value moved into B's row does not open there.
    const [rowA, rowB] = await TenantContext.runWithSystemAccess(() =>
      Promise.all([prisma.tenantSecret.findFirstOrThrow({ where: { companyId: a.companyId } }), prisma.tenantSecret.findFirstOrThrow({ where: { companyId: b.companyId } })]),
    );
    await TenantContext.runWithSystemAccess(() =>
      prisma.tenantSecret.update({ where: { id: rowB.id }, data: { wrappedKey: rowA.wrappedKey, ciphertext: rowA.ciphertext } }),
    );
    await expect(asTenant(b.companyId, () => app.get(SecretVaultService).reveal('SHARED', 'e2e'))).rejects.toThrow(/could not be decrypted/);

    // A role without api:manage cannot list or write secrets.
    const role = await TenantContext.runWithSystemAccess(() => prisma.role.findFirstOrThrow({ where: { name: RoleName.WAREHOUSE_STAFF } }));
    const email = `vault-staff-${Date.now()}@e2e.local`;
    await authed(app, a.token).post('/api/v1/users').send({ name: 'Staff', email, password: 'E2eStaff@12345', roleId: role.id, shopId: a.shopId }).expect(201);
    const staff = authed(app, (await login(app, email, 'E2eStaff@12345')).accessToken);
    await staff.get('/api/v1/integrations/secrets').expect(403);
    await staff.put('/api/v1/integrations/secrets/X').send({ value: 'y' }).expect(403);
  });

  it('is the only way a workflow webhook carries a credential', async () => {
    if (!E2E_DB_ENABLED) return;
    const t = await seedWorkflowMasterData(app);
    const graph = (headers: Record<string, string>, url = 'https://hooks.example.com/in') => ({
      name: 'Tell the ERP',
      key: `e2e-vault-${Date.now()}`,
      nodes: [
        { key: 'start', kind: 'ENTRY' },
        { key: 'tell', kind: 'ACTION', action: { type: 'webhook', params: { url, headers } } },
        { key: 'end', kind: 'TERMINAL', terminalReason: 'told' },
      ],
      edges: [{ from: 'start', to: 'tell' }, { from: 'tell', to: 'end' }],
    });
    const save = (body: unknown) => authed(app, adminToken).post(`/api/v1/platform/tenants/${t.companyId}/workflows`).send(body);

    const plaintext = await save(graph({ Authorization: 'Bearer sk_live_inline' }));
    expect(plaintext.status).toBe(422);
    expect(JSON.stringify(plaintext.body)).toContain('PLAINTEXT_CREDENTIAL');
    expect((await save(graph({}, 'https://hooks.example.com/in?api_key=inline'))).status).toBe(422);
    await save(graph({ Authorization: 'Bearer {{secret:ERP_TOKEN}}' })).expect(201);

    // At run time, a reference to a secret the tenant doesn't have fails for good and echoes nothing.
    process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS = 'hooks.example.com';
    await asTenant(t.companyId, () => app.get(FeatureFlagsService).setEnabled(t.companyId, 'connectors', true));
    await asTenant(t.companyId, () =>
      prisma.$transaction((tx) =>
        app.get(OutboxService).emit(tx, {
          eventType: 'workflow.action-requested',
          eventVersion: 1,
          aggregateType: 'followup-thread',
          aggregateId: t.companyId,
          companyId: t.companyId,
          payload: { workflowKey: 'k', workflowVersion: 1, threadId: t.companyId, nodeKey: 'tell', actionType: 'webhook', params: { url: 'https://hooks.example.com/in', headers: { Authorization: 'Bearer {{secret:MISSING}}' } } },
        }),
      ),
    );
    await settleRelay(app, t.companyId);
    const [execution] = await asTenant(t.companyId, () => prisma.connectorExecution.findMany({ where: { companyId: t.companyId } }));
    expect(execution).toMatchObject({ status: 'FAILED', detail: expect.stringContaining('secret unavailable') });
    delete process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS;
  });

  it('refuses writes when the vault has no master key', async () => {
    if (!E2E_DB_ENABLED) return;
    const t: WorkflowContext = await seedWorkflowMasterData(app);
    const keys = process.env.SECRET_VAULT_KEYS;
    delete process.env.SECRET_VAULT_KEYS;
    try {
      await authed(app, t.token).put('/api/v1/integrations/secrets/X').send({ value: 'y' }).expect(503);
      await authed(app, t.token).get('/api/v1/integrations/secrets').expect(200);
    } finally {
      process.env.SECRET_VAULT_KEYS = keys;
    }
  });

  it('holds a company to its secret limit, and always lets it rotate the ones it has', async () => {
    if (!E2E_DB_ENABLED) return;
    const t: WorkflowContext = await seedWorkflowMasterData(app);
    const other: WorkflowContext = await seedWorkflowMasterData(app);
    const previous = process.env.MAX_SECRETS_PER_COMPANY;
    process.env.MAX_SECRETS_PER_COMPANY = '2';
    try {
      const api = authed(app, t.token);
      // Two at once: the limit is checked under a per-company lock, so both fit and no more.
      await Promise.all(['A', 'B'].map((name) => api.put(`/api/v1/integrations/secrets/${name}`).send({ value: `v-${name}` }).expect(200)));
      const third = await api.put('/api/v1/integrations/secrets/C').send({ value: 'v' });
      expect(third.status).toBe(403);
      expect(third.body.error).toMatchObject({ code: 'INTEGRATION_LIMIT_REACHED' });
      await api.put('/api/v1/integrations/secrets/A').send({ value: 'rotated' }).expect(200);
      // Another company has its own allowance.
      await authed(app, other.token).put('/api/v1/integrations/secrets/C').send({ value: 'v' }).expect(200);
      await api.delete('/api/v1/integrations/secrets/B').expect(204);
      await api.put('/api/v1/integrations/secrets/C').send({ value: 'v' }).expect(200);
    } finally {
      process.env.MAX_SECRETS_PER_COMPANY = previous;
    }
  });
});
