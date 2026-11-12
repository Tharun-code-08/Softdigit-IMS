import { randomBytes } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import type { SmtpTransport, SmtpTransportOptions } from '../src/common/integrations/smtp/smtp-client';
import { GraphDunningExecutor } from '../src/common/workflow-engine/graph/graph-dunning-executor.service';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { ConnectionsService } from '../src/modules/integrations/connections.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { settleRelay } from './helpers/relay';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';
const PASSWORD = 'app-pass-9f8e7d6c';
type Test = { ok: boolean; status: number | null; latencyMs: number; detail: string };

/** A mail server that records the sessions opened to it and the mail it was given. */
function fakeMailServer() {
  const opened: SmtpTransportOptions[] = [];
  const mails: Record<string, unknown>[] = [];
  const failures: unknown[] = [];
  const createTransport = (options: SmtpTransportOptions): SmtpTransport => {
    opened.push(options);
    const run = async <T>(ok: () => T): Promise<T> => {
      const failure = failures.shift();
      if (failure) throw failure;
      return ok();
    };
    return {
      verify: () => run(() => true),
      sendMail: (mail) =>
        run(() => {
          mails.push(mail);
          return { messageId: `<m${mails.length}@smtp.example.com>`, accepted: mail.to as string[], rejected: [] };
        }),
      close: () => undefined,
    };
  };
  return { deps: { resolve: async () => [{ address: '93.184.216.34', family: 4 }], createTransport }, opened, mails, failures };
}

/**
 * SMTP connections (E17, #195): a company's own mail server in the hub. Its
 * password stays in the vault, its test signs in through the egress guard and
 * sends nothing, and a workflow's email step leaves through it.
 */
describe('SMTP connections (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;
  const saved = { allowlist: process.env.PLATFORM_ADMIN_EMAILS, keys: process.env.SECRET_VAULT_KEYS, hosts: process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS };
  jest.setTimeout(120_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
    process.env.SECRET_VAULT_KEYS = `m1:${randomBytes(32).toString('base64')}`;
    process.env.WEBHOOK_EGRESS_ALLOWED_HOSTS = 'smtp.example.com,erp.example.com';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    adminToken = (await login(app)).accessToken;
  });

  afterAll(async () => {
    if (!E2E_DB_ENABLED) return;
    for (const [key, value] of [['PLATFORM_ADMIN_EMAILS', saved.allowlist], ['SECRET_VAULT_KEYS', saved.keys], ['WEBHOOK_EGRESS_ALLOWED_HOSTS', saved.hosts]] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await app.close();
  });

  const asTenant = <T>(companyId: string, fn: () => Promise<T>) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
  const audits = (companyId: string) =>
    TenantContext.runWithSystemAccess(() =>
      prisma.auditLog.findMany({ where: { companyId, entityType: { in: ['IntegrationConnection', 'TenantSecret'] } }, orderBy: { createdAt: 'asc' }, select: { action: true, newValues: true } }),
    );
  const MAILBOX = { kind: 'SMTP', baseUrl: 'smtp://SMTP.Example.com', headers: { from: 'Acme Billing <billing@example.com>' }, auth: { type: 'smtp_login', username: 'billing@example.com', password: '{{secret:SMTP_PASSWORD}}' } };

  it("keeps a mail server's password in the vault, signs in for its test through the egress guard, and redacts what the server says", async () => {
    if (!E2E_DB_ENABLED) return;
    const t = await seedWorkflowMasterData(app);
    const api = authed(app, t.token);
    await api.put('/api/v1/integrations/secrets/SMTP_PASSWORD').send({ value: PASSWORD }).expect(200);

    // What a mail server connection is not.
    const refused = async (body: Record<string, unknown>) => (await api.put('/api/v1/integrations/connections/mail').send({ ...MAILBOX, ...body }).expect(400)).body.error as { code: string; message: string };
    expect(await refused({ baseUrl: 'https://smtp.example.com' })).toMatchObject({ code: 'BAD_CONNECTION', message: expect.stringContaining('smtp://host:587') });
    expect((await refused({ baseUrl: 'smtp://smtp.example.com:8025' })).message).toBe("A mail server's port is one of 25, 465, 587, 2525");
    expect((await refused({ baseUrl: 'smtp://billing:secret@smtp.example.com' })).code).toBe('BAD_CONNECTION');
    expect((await refused({ auth: { ...MAILBOX.auth, password: PASSWORD } })).code).toBe('PLAINTEXT_CREDENTIAL');
    expect((await refused({ auth: null })).code).toBe('BAD_CONNECTION');
    expect((await refused({ auth: { type: 'oauth2_client_credentials', tokenUrl: 'https://login.example.com/token', clientId: 'x', clientSecret: '{{secret:SMTP_PASSWORD}}' } })).code).toBe('BAD_AUTH');
    expect((await refused({ headers: { 'X-Mailer': 'ims' } })).message).toBe('A mail server connection takes no header but From and Reply-To: remove X-Mailer');
    expect((await refused({ headers: { From: 'not an address' } })).code).toBe('BAD_CONNECTION');
    expect((await refused({ testPath: '/health' })).code).toBe('BAD_CONNECTION');
    // With a user name that is not an address, the mail must say who it is from.
    expect((await refused({ headers: {}, auth: { ...MAILBOX.auth, username: 'apikey' } })).message).toMatch(/^Say who the mail is from/);
    // The sign-in is a mail server's alone.
    expect((await api.put('/api/v1/integrations/connections/erp').send({ baseUrl: 'https://erp.example.com', auth: MAILBOX.auth }).expect(400)).body.error).toMatchObject({ code: 'BAD_AUTH' });

    // Stored as it is read: the host in lower case, the port said, the headers by their own names.
    const created = unwrap<Record<string, unknown>>((await api.put('/api/v1/integrations/connections/mail').send(MAILBOX).expect(200)).body);
    expect(created).toMatchObject({ name: 'mail', kind: 'SMTP', baseUrl: 'smtp://smtp.example.com:587', headers: { From: 'Acme Billing <billing@example.com>' }, auth: MAILBOX.auth });

    // The test signs in with the password from the vault, at the address that was checked, and sends nothing.
    const server = fakeMailServer();
    const svc = app.get(ConnectionsService);
    svc.smtpDeps = server.deps;
    try {
      const ok = unwrap<Test>((await api.post('/api/v1/integrations/connections/mail/test').expect(200)).body);
      expect(ok).toMatchObject({ ok: true, status: 250, detail: 'SMTP smtp.example.com:587 (STARTTLS): signed in; mail goes from billing@example.com' });
      expect(server.opened).toEqual([expect.objectContaining({ address: '93.184.216.34', servername: 'smtp.example.com', port: 587, secure: false, user: 'billing@example.com', pass: PASSWORD })]);
      expect(server.mails).toEqual([]);

      // A refusal that echoes the password, plain or as the session carries it, comes back redacted.
      const encoded = Buffer.from(`\0billing@example.com\0${PASSWORD}`).toString('base64');
      server.failures.push(Object.assign(new Error('Invalid login'), { code: 'EAUTH', responseCode: 535, response: `535 5.7.8 Bad credentials for ${PASSWORD} (${encoded})` }));
      const failed = unwrap<Test>((await api.post('/api/v1/integrations/connections/mail/test').expect(200)).body);
      expect(failed).toMatchObject({ ok: false, status: 535, detail: 'smtp: sign-in refused: 535 5.7.8 Bad credentials for [REDACTED] ([REDACTED])' });

      // TLS from the start, on its own port, when the address says so; the kind never changes.
      const moved = unwrap<Record<string, unknown>>((await api.patch('/api/v1/integrations/connections/mail').send({ baseUrl: 'smtps://smtp.example.com', headers: { 'reply-to': 'accounts@example.com', From: 'billing@example.com' } }).expect(200)).body);
      expect(moved).toMatchObject({ baseUrl: 'smtps://smtp.example.com:465', headers: { From: 'billing@example.com', 'Reply-To': 'accounts@example.com' } });
      expect((await api.patch('/api/v1/integrations/connections/mail').send({ kind: 'REST' }).expect(400)).body.error.code).toBe('BAD_CONNECTION');
      expect(unwrap<Test>((await api.post('/api/v1/integrations/connections/mail/test').expect(200)).body).detail).toBe('SMTP smtp.example.com:465 (TLS): signed in; mail goes from billing@example.com');
      expect(server.opened.at(-1)).toMatchObject({ port: 465, secure: true });

      // A host off the allowlist is refused before the password is read.
      await api.put('/api/v1/integrations/connections/other').send({ ...MAILBOX, baseUrl: 'smtp://mail.other.test' }).expect(200);
      const reveals = (await audits(t.companyId)).filter((a) => a.action === 'SECRET_ACCESSED').length;
      const blocked = unwrap<Test>((await api.post('/api/v1/integrations/connections/other/test').expect(200)).body);
      expect(blocked).toMatchObject({ ok: false, status: null, detail: 'blocked: Mail server host mail.other.test is not on the egress allowlist' });
      expect((await audits(t.companyId)).filter((a) => a.action === 'SECRET_ACCESSED')).toHaveLength(reveals);

      // A mail server takes no syncs, and nothing listed or audited holds the password.
      expect((await api.put('/api/v1/integrations/syncs/mail-invoices').send({ connection: 'mail', intervalMinutes: 15 }).expect(400)).body.error).toMatchObject({
        code: 'BAD_SYNC',
        message: 'An SMTP connection takes no syncs',
      });
      const listed = unwrap<unknown[]>((await api.get('/api/v1/integrations/connections').expect(200)).body);
      const trail = await audits(t.companyId);
      expect(trail.map((a) => a.action)).toEqual(expect.arrayContaining(['CONNECTION_CREATED', 'CONNECTION_UPDATED', 'CONNECTION_TESTED', 'SECRET_ACCESSED']));
      expect(JSON.stringify([listed, trail])).not.toContain(PASSWORD);
      expect(JSON.stringify([listed, trail])).not.toContain(encoded);
    } finally {
      svc.smtpDeps = {};
    }
  });

  it("sends a workflow's email step through the company's own mail server, with the run's fields, and no other company's", async () => {
    if (!E2E_DB_ENABLED) return;
    const t = await seedWorkflowMasterData(app);
    const other = await seedWorkflowMasterData(app);
    const api = authed(app, t.token);
    const admin = authed(app, adminToken);
    for (const feature of ['graph-execution', 'connectors'] as const) await asTenant(t.companyId, () => app.get(FeatureFlagsService).setEnabled(t.companyId, feature, true));
    await api.put('/api/v1/integrations/secrets/SMTP_PASSWORD').send({ value: PASSWORD }).expect(200);
    await api.put('/api/v1/integrations/connections/mail').send(MAILBOX).expect(200);
    await api.put('/api/v1/integrations/connections/erp').send({ baseUrl: 'https://erp.example.com' }).expect(200);

    const graph = (params: Record<string, unknown>) => ({
      name: 'Tell accounts',
      key: 'invoice-dunning',
      nodes: [
        { key: 'start', kind: 'ENTRY' },
        { key: 'tell-accounts', kind: 'ACTION', action: { type: 'smtp.send', params: { connection: 'mail', to: 'accounts@example.com', subject: 'Invoice {{invoice.number}} is overdue', text: '{{customer.name}} owes {{invoice.balance}}, due {{invoice.dueDate}}.', ...params } } },
        { key: 'end', kind: 'TERMINAL', terminalReason: 'told' },
      ],
      edges: [{ from: 'start', to: 'tell-accounts' }, { from: 'tell-accounts', to: 'end' }],
    });
    const publish = (companyId: string, params: Record<string, unknown> = {}) => admin.post(`/api/v1/platform/tenants/${companyId}/workflows`).send(graph(params));
    // Refused when saved: a field for an address, a REST connection, a mail server of another company.
    for (const [params, code] of [[{ to: '{{customer.email}}' }, 'BAD_MAIL'], [{ connection: 'erp' }, 'CONNECTION_KIND'], [{ subject: '{{invoice.amount}}' }, 'UNKNOWN_FIELD'], [{ html: '<b>x</b>' }, 'UNKNOWN_PARAM']] as const) {
      const res = await publish(t.companyId, params);
      expect(res.status).toBe(422);
      expect(JSON.stringify(res.body)).toContain(code);
    }
    expect(JSON.stringify((await publish(other.companyId)).body)).toContain('UNKNOWN_CONNECTION');
    await publish(t.companyId).expect(201);

    // An overdue invoice's thread reaches the step, which the connector runner sends.
    const invoice = unwrap<{ id: string; invoiceNumber: string }>(
      (await api.post('/api/v1/invoices').send({ shopId: t.shopId, customerId: t.customerId, totalValue: 250, dueDate: '2020-01-01' }).expect(201)).body,
    );
    const customer = await asTenant(t.companyId, () => prisma.customer.findUniqueOrThrow({ where: { id: t.customerId }, select: { customerName: true } }));
    await asTenant(t.companyId, () =>
      prisma.followupThread.create({ data: { companyId: t.companyId, entityType: 'invoice', entityId: invoice.id, customerId: t.customerId, state: 'ACTIVE', nextActionAt: new Date(0) } }),
    );
    const server = fakeMailServer();
    const svc = app.get(ConnectionsService);
    svc.smtpDeps = server.deps;
    try {
      // The server is busy the first time: the step is retried, and the message goes once.
      server.failures.push(Object.assign(new Error('busy'), { code: 'EENVELOPE', responseCode: 451, response: '451 4.3.0 Try again later' }));
      await TenantContext.runWithSystemAccess(() => app.get(GraphDunningExecutor).sweep());
      await settleRelay(app, t.companyId);
      const runs = async () => unwrap<{ items: Record<string, unknown>[] }>((await api.get('/api/v1/integrations/executions?actionType=smtp.send').expect(200)).body).items;
      expect(await runs()).toEqual([expect.objectContaining({ status: 'RETRYING', actionType: 'smtp.send', connection: 'mail', target: 'accounts@example.com', detail: 'smtp: 451 4.3.0 Try again later' })]);
      expect(server.mails).toEqual([]);

      await TenantContext.runWithSystemAccess(() => prisma.outboxEvent.updateMany({ where: { companyId: t.companyId, status: 'FAILED' }, data: { nextAttemptAt: new Date(0) } }));
      await settleRelay(app, t.companyId);
      expect(await runs()).toEqual([expect.objectContaining({ status: 'SUCCEEDED', attempts: 2, detail: 'smtp: sent to 1 recipient' })]);
      expect(server.mails).toEqual([
        expect.objectContaining({
          from: { name: 'Acme Billing', address: 'billing@example.com' },
          to: ['accounts@example.com'],
          subject: `Invoice ${invoice.invoiceNumber} is overdue`,
          text: `${customer.customerName} owes 250, due 2020-01-01.`,
          headers: expect.objectContaining({ 'Auto-Submitted': 'auto-generated' }),
        }),
      ]);
      // Nothing recorded holds the password, and the other company sees none of it.
      expect(JSON.stringify(await runs())).not.toContain(PASSWORD);
      expect(unwrap<{ items: unknown[] }>((await authed(app, other.token).get('/api/v1/integrations/executions').expect(200)).body).items).toEqual([]);
    } finally {
      svc.smtpDeps = {};
    }
  });
});
