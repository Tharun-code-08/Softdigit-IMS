import { createHmac, randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { BillingCycle, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import request = require('supertest');
import { TenantContext } from '../src/common/tenant/tenant-context';
import { MetaGraphClient } from '../src/modules/whatsapp-business/meta-graph.client';
import { WHATSAPP_DOCUMENT_KIND_KEYS } from '../src/modules/whatsapp-business/whatsapp-business.constants';
import { WhatsAppBusinessService } from '../src/modules/whatsapp-business/whatsapp-business.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { authed, login, unwrap } from './helpers/e2e-http';

const asSystem = <T>(fn: () => PromiseLike<T>) => TenantContext.runWithSystemAccess(async () => await fn());

/**
 * Softdigit's own number as the default WhatsApp sender, and the Control Center's switch, with
 * row-level security on. Meta is never called.
 */
describe('WhatsApp platform sender (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let adminToken: string;
  let companyId = '';
  const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';
  const tag = randomUUID().slice(0, 6).toLowerCase();
  const digits = () => String(Math.floor(1e14 + Math.random() * 8e14));
  const PLATFORM = digits();
  const WABA = digits();
  const RECIPIENT = `9197${String(Math.floor(1e7 + Math.random() * 8e7))}`;
  const APP_SECRET = 'e2e-app-secret';
  const saved: Record<string, string | undefined> = {};
  const sent: Array<{ phoneNumberId: string; token: string; to: string; body: string }> = [];
  const templates = new Map<string, string>();
  jest.setTimeout(120_000);

  const url = () => `/api/v1/platform/tenants/${companyId}/whatsapp-sender`;

  async function fromMeta(value: Record<string, unknown>) {
    const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value }] }] });
    const signature = `sha256=${createHmac('sha256', APP_SECRET).update(body).digest('hex')}`;
    const res = await request(app.getHttpServer()).post('/api/v1/agent-platform/whatsapp/webhook').set('Content-Type', 'application/json').set('x-hub-signature-256', signature).send(body);
    expect(res.status).toBeLessThan(300);
  }

  async function eventually<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
    let value = await read();
    for (let i = 0; i < 50 && !done(value); i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      value = await read();
    }
    return value;
  }

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    const env = {
      WHATSAPP_PHONE_NUMBER_ID: PLATFORM,
      WHATSAPP_PLATFORM_WABA_ID: WABA,
      WHATSAPP_ACCESS_TOKEN: 'platform-token',
      WHATSAPP_DISPLAY_NUMBER: '+91 90000 00000',
      WHATSAPP_DEFAULT_SENDER_PHONE_NUMBER_ID: '',
      WHATSAPP_APP_SECRET: APP_SECRET,
      META_APP_ID: '999',
      PLATFORM_ADMIN_EMAILS: ADMIN_EMAIL,
      SMTP_CREDENTIALS_KEY: 'e2e-credentials-key-for-whatsapp',
      MFA_REQUIRED_ROLES: '',
    };
    for (const [key, value] of Object.entries(env)) { saved[key] = process.env[key]; process.env[key] = value; }
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const graph = app.get(WhatsAppBusinessService)['graph'] as MetaGraphClient;
    for (const client of new Set([graph, app.get(MetaGraphClient)])) {
      jest.spyOn(client, 'sendText').mockImplementation(async (phoneNumberId: string, token: string, to: string, body: string) => {
        sent.push({ phoneNumberId, token, to, body });
        return 'wamid.reply';
      });
      jest.spyOn(client, 'findTemplate').mockImplementation(async (_waba: string, _token: string, name: string) => ({
        id: `t-${name}`,
        status: templates.get('status') ?? 'PENDING',
        rejectedReason: undefined,
      }) as never);
    }
    adminToken = (await login(app)).accessToken;
    const company = await asSystem(() =>
      prisma.company.create({
        data: {
          companyCode: `WP${tag}`.toUpperCase(),
          companyName: `Borrower ${tag}`,
          subscriptionPlan: SubscriptionPlan.PLUS,
          subscriptionStatus: SubscriptionStatus.ACTIVE,
          billingCycle: BillingCycle.YEARLY,
          subscriptionEndsAt: new Date(Date.now() + 30 * 864e5),
        },
      }),
    );
    companyId = company.id;
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (!app) return;
    await asSystem(async () => {
      await prisma.documentWhatsAppOutbox.deleteMany({ where: { companyId } });
      await prisma.whatsAppDocumentSettings.deleteMany({ where: { companyId } });
      await prisma.whatsAppMessageTemplate.deleteMany({ where: { companyId } });
      await deleteTestCompanies(prisma, [companyId]);
    });
    await app.close();
  });

  it('sends for a workspace with no number from Softdigit’s own', async () => {
    if (!E2E_DB_ENABLED) return;
    const creds = await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () =>
      app.get(WhatsAppBusinessService).credentialsFor(companyId, 'invoice', { anyKind: true }),
    );
    expect(creds).toEqual({ companyId, wabaId: WABA, phoneNumberId: PLATFORM, accessToken: 'platform-token' });
  });

  it('switches the workspace in the Control Center only once every template is approved', async () => {
    if (!E2E_DB_ENABLED) return;
    const admin = () => authed(app, adminToken);
    const before = unwrap<any>((await admin().get(url()).expect(200)).body) as any;
    expect(before.options).toMatchObject([{ source: 'PLATFORM', phoneNumberId: PLATFORM, ready: false }]);
    expect(before.current).toBe(PLATFORM);

    const refused = await admin().put(url()).send({ phoneNumberId: PLATFORM, reason: 'try early' });
    expect(refused.status).toBe(409);

    templates.set('status', 'APPROVED');
    const after = unwrap<any>((await admin().put(url()).send({ phoneNumberId: PLATFORM, reason: 'templates approved' }).expect(200)).body) as any;
    expect(after.choice).toBe(PLATFORM);
    expect(after.options[0].templates).toHaveLength(WHATSAPP_DOCUMENT_KIND_KEYS.length);
    expect(after.options[0].ready).toBe(true);
    expect(JSON.stringify(after)).not.toContain('platform-token');

    const back = unwrap<any>((await admin().put(url()).send({ phoneNumberId: null, reason: 'automatic' }).expect(200)).body) as any;
    expect(back.choice).toBeNull();

    // Both changes are on the workspace's own audit trail.
    const trail = await asSystem(() => prisma.auditLog.count({ where: { companyId, entityType: 'WhatsAppSender' } }));
    expect(trail).toBe(2);
  });

  it('refuses anyone who is not signed in', async () => {
    if (!E2E_DB_ENABLED) return;
    await request(app.getHttpServer()).get(url()).expect(401);
  });

  it('ticks a delivery and records a STOP sent to Softdigit’s number', async () => {
    if (!E2E_DB_ENABLED) return;
    await asSystem(() =>
      prisma.documentWhatsAppOutbox.create({
        data: { companyId, entityType: 'invoice', entityId: randomUUID(), documentNumber: 'INV-P1', trigger: 'MANUAL', recipient: RECIPIENT, status: 'SENT', providerMessageId: `wamid.p-${tag}`, senderPhoneNumberId: PLATFORM, sentAt: new Date() },
      }),
    );
    await fromMeta({ metadata: { phone_number_id: PLATFORM }, statuses: [{ id: `wamid.p-${tag}`, status: 'delivered', timestamp: '1796465529', recipient_id: RECIPIENT }] });
    const row = await eventually(
      () => asSystem(() => prisma.documentWhatsAppOutbox.findFirstOrThrow({ where: { providerMessageId: `wamid.p-${tag}` } })),
      (value) => value.status === 'DELIVERED',
    );
    expect(row.status).toBe('DELIVERED');

    await fromMeta({ metadata: { phone_number_id: PLATFORM }, messages: [{ from: RECIPIENT, id: `wamid.stop-${tag}`, type: 'text', text: { body: 'STOP' } }] });
    await eventually(async () => sent.length, (count) => count > 0);
    const settings = await asSystem(() => prisma.whatsAppDocumentSettings.findUnique({ where: { companyId } }));
    expect(settings?.optedOutNumbers).toEqual([RECIPIENT]);
    expect(sent).toEqual([{ phoneNumberId: PLATFORM, token: 'platform-token', to: RECIPIENT, body: expect.stringContaining(`messages from Borrower ${tag}`) }]);
  });
});
