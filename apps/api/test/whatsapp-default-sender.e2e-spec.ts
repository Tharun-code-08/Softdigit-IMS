import { createHmac, randomUUID } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import { BillingCycle, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import request = require('supertest');
import { encryptSecret, getSmtpCredentialsKey } from '../src/common/crypto/secret-cipher';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { MetaGraphClient } from '../src/modules/whatsapp-business/meta-graph.client';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { unwrap } from './helpers/e2e-http';

const asSystem = <T>(fn: () => PromiseLike<T>) => TenantContext.runWithSystemAccess(async () => await fn());

/**
 * The default WhatsApp sender with row-level security on: a workspace with no number of its own reads
 * the number another workspace connected, and Meta's reports and STOP replies on that number reach the
 * workspace each one concerns. Meta is never called.
 */
describe('WhatsApp default sender (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const tag = randomUUID().slice(0, 6).toLowerCase();
  const digits = () => String(Math.floor(1e14 + Math.random() * 8e14));
  const SHARED = digits();
  const OWN = digits();
  const RECIPIENT = `9198${String(Math.floor(1e7 + Math.random() * 8e7))}`;
  const APP_SECRET = 'e2e-app-secret';
  const PASSWORD = 'Wa-Shared-Pass-2026!';
  const saved: Record<string, string | undefined> = {};
  const created: string[] = [];
  const emails: string[] = [];
  const ids = { owner: '', borrower: '', ownNumber: '' };
  const sent: Array<{ phoneNumberId: string; token: string; to: string; body: string }> = [];
  jest.setTimeout(120_000);

  const http = () => request(app.getHttpServer());

  async function workspace(name: string) {
    const company = await asSystem(() =>
      prisma.company.create({
        data: {
          companyCode: `WD${name}${tag}`.toUpperCase().slice(0, 20),
          companyName: `${name} ${tag}`,
          subscriptionPlan: SubscriptionPlan.PLUS,
          subscriptionStatus: SubscriptionStatus.ACTIVE,
          billingCycle: BillingCycle.YEARLY,
          subscriptionEndsAt: new Date(Date.now() + 30 * 864e5),
        },
      }),
    );
    created.push(company.id);
    return company.id;
  }

  async function connect(companyId: string, phoneNumberId: string, token: string, verifiedName: string) {
    await asSystem(() =>
      prisma.channelAccount.create({
        data: {
          companyId,
          channel: 'WHATSAPP',
          provider: 'meta',
          businessAccountId: `waba-${phoneNumberId}`,
          phoneNumberId,
          displayPhone: '+1 555 873 3190',
          verifiedName,
          accessToken: encryptSecret(token, getSmtpCredentialsKey()),
          status: 'ACTIVE',
        },
      }),
    );
  }

  async function documentSent(companyId: string, providerMessageId: string) {
    await asSystem(() =>
      prisma.documentWhatsAppOutbox.create({
        data: {
          companyId,
          entityType: 'invoice',
          entityId: randomUUID(),
          documentNumber: `INV-${providerMessageId}`,
          trigger: 'MANUAL',
          recipient: RECIPIENT,
          status: 'SENT',
          providerMessageId,
          sentAt: new Date(),
        },
      }),
    );
  }

  /** Posts to the webhook exactly as Meta does: no sign-in, a signed raw body. */
  async function fromMeta(value: Record<string, unknown>) {
    const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value }] }] });
    const signature = `sha256=${createHmac('sha256', APP_SECRET).update(body).digest('hex')}`;
    const res = await http().post('/api/v1/agent-platform/whatsapp/webhook').set('Content-Type', 'application/json').set('x-hub-signature-256', signature).send(body);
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

  const optedOut = async (companyId: string) =>
    (await asSystem(() => prisma.whatsAppDocumentSettings.findUnique({ where: { companyId } })))?.optedOutNumbers ?? [];

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    const env = {
      WHATSAPP_DEFAULT_SENDER_PHONE_NUMBER_ID: SHARED,
      WHATSAPP_APP_SECRET: APP_SECRET,
      META_APP_ID: '999',
      WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID: '888',
      SMTP_CREDENTIALS_KEY: 'e2e-credentials-key-for-whatsapp',
      MFA_REQUIRED_ROLES: '',
    };
    for (const [key, value] of Object.entries(env)) { saved[key] = process.env[key]; process.env[key] = value; }
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    jest.spyOn(app.get(MetaGraphClient), 'sendText').mockImplementation(async (phoneNumberId: string, token: string, to: string, body: string) => {
      sent.push({ phoneNumberId, token, to, body });
      return 'wamid.reply';
    });

    ids.owner = await workspace('Hq');
    ids.borrower = await workspace('Borrower');
    ids.ownNumber = await workspace('Own');
    await connect(ids.owner, SHARED, 'shared-token', 'Welsolved');
    await connect(ids.ownNumber, OWN, 'own-token', 'Own Shop');
    await documentSent(ids.borrower, `wamid.borrower-${tag}`);
    await documentSent(ids.ownNumber, `wamid.own-${tag}`);
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (!app) return;
    await asSystem(async () => {
      const users = (await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } })).map((u) => u.id);
      await prisma.session.deleteMany({ where: { userId: { in: users } } });
      await prisma.auditLog.deleteMany({ where: { userId: { in: users } } }).catch(() => undefined);
      await prisma.documentWhatsAppOutbox.deleteMany({ where: { companyId: { in: created } } });
      await prisma.whatsAppDocumentSettings.deleteMany({ where: { companyId: { in: created } } });
      await prisma.channelAccount.deleteMany({ where: { companyId: { in: created } } });
      await prisma.companyMembership.deleteMany({ where: { companyId: { in: created } } });
      await deleteTestCompanies(prisma, created);
      await prisma.user.deleteMany({ where: { id: { in: users } } });
    });
    await app.close();
  });

  it('shows a workspace with no number the shared one, from inside its own request', async () => {
    if (!E2E_DB_ENABLED) return;
    const email = `wa-default-${tag}@e2e.local`;
    emails.push(email);
    await asSystem(async () => {
      const role = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
      const shop = await prisma.shop.create({ data: { companyId: ids.borrower, shopNumber: `WD-${tag}`, shopName: `Shop ${tag}`, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `wd-shop-${tag}@e2e.local` } });
      await prisma.user.create({ data: { name: 'Borrower owner', email, passwordHash: await bcrypt.hash(PASSWORD, 4), roleId: role.id, shopId: shop.id } });
    });
    const signedIn = unwrap<{ accessToken: string }>((await http().post('/api/v1/auth/login').send({ email, password: PASSWORD }).expect(201)).body) as { accessToken: string };

    const res = await http().get('/api/v1/settings/whatsapp-business').set('Authorization', `Bearer ${signedIn.accessToken}`).expect(200);
    const overview = unwrap<Record<string, unknown>>(res.body) as Record<string, unknown>;

    expect(overview.connection).toBeNull();
    expect(overview.defaultSender).toEqual({ verifiedName: 'Welsolved', displayPhone: '+1 555 873 3190' });
    expect(JSON.stringify(overview)).not.toContain('shared-token');
  });

  it('ticks the delivery on the sending workspace’s document, not the number owner’s', async () => {
    if (!E2E_DB_ENABLED) return;
    await fromMeta({ metadata: { phone_number_id: SHARED }, statuses: [{ id: `wamid.borrower-${tag}`, status: 'delivered', timestamp: '1796465529', recipient_id: RECIPIENT }] });

    const row = await eventually(
      () => asSystem(() => prisma.documentWhatsAppOutbox.findFirstOrThrow({ where: { providerMessageId: `wamid.borrower-${tag}` } })),
      (value) => value.status === 'DELIVERED',
    );
    expect(row.status).toBe('DELIVERED');
    expect(row.companyId).toBe(ids.borrower);
  });

  it('records a STOP for the shop that used the shared number only, and confirms it from there', async () => {
    if (!E2E_DB_ENABLED) return;
    await fromMeta({ metadata: { phone_number_id: SHARED }, messages: [{ from: RECIPIENT, id: `wamid.stop-${tag}`, type: 'text', text: { body: 'STOP' } }] });

    await eventually(async () => sent.length, (count) => count > 0);
    expect(await optedOut(ids.borrower)).toEqual([RECIPIENT]);
    expect(await optedOut(ids.ownNumber)).toEqual([]);
    expect(await optedOut(ids.owner)).toEqual([]);
    expect(sent).toEqual([{ phoneNumberId: SHARED, token: 'shared-token', to: RECIPIENT, body: expect.stringContaining(`messages from Borrower ${tag}`) }]);
  });
});
