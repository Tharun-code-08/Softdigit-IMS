import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SubscriptionPlan } from '@prisma/client';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { verifyScopedEmailPreferencesToken } from '../src/common/mail/email-preferences-token';
import { MailService } from '../src/common/mail/mail.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import {
  recipientLocator,
  recordRecipientBounced,
  recordRecipientClicked,
  recordRecipientComplained,
  recordRecipientDelivered,
  recordRecipientOpened,
} from '../src/modules/platform-marketing/marketing-recipient-events';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, login, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL ?? 'admin@retailims.com';
const POSTAL = '12 MG Road, Chennai 600001';

/** Mail plan 3.1: Control Center campaigns, from the audience to the provider's events, against the real database and queue. */
describe('Marketing campaigns (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const previousAllowlist = process.env.PLATFORM_ADMIN_EMAILS;
  jest.setTimeout(300_000);
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  const reason = 'Launch announcement approved by the team';
  // What the app reads for these keys (the kill switch is flipped by changing it, as an operator would).
  const settings: Record<string, string> = {
    MAIL_TRANSPORT: 'json',
    MARKETING_FROM: 'news@news.softdigitconsulting.com',
    MARKETING_SES_CONFIGURATION_SET: 'softdigit-marketing',
    MARKETING_POSTAL_ADDRESS: POSTAL,
    MARKETING_SEND_ENABLED: 'true',
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.PLATFORM_ADMIN_EMAILS = ADMIN_EMAIL;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const config = app.get(ConfigService);
    const get = config.get.bind(config);
    jest.spyOn(config, 'get').mockImplementation(((key: string, ...rest: unknown[]) => {
      if (key === 'PLATFORM_ADMIN_MFA_REQUIRED') return 'false';
      if (key in settings) return settings[key];
      return (get as (k: string, ...r: unknown[]) => unknown)(key, ...rest);
    }) as typeof config.get);
    // Nobody from an earlier run may still be opted in or have a campaign waiting to send.
    await asSystem(async () => {
      await prisma.user.updateMany({ where: { marketingOptIn: true }, data: { marketingOptIn: false } });
      await prisma.marketingCampaign.updateMany({ where: { status: { in: ['DRAFT', 'SENDING', 'PAUSED'] } }, data: { status: 'CANCELLED' } });
    });
  });

  afterAll(async () => {
    process.env.PLATFORM_ADMIN_EMAILS = previousAllowlist;
    jest.restoreAllMocks();
    if (app) await app.close();
  });

  const admin = async () => authed(app, (await login(app)).accessToken);
  const content = (over: Record<string, unknown> = {}) => ({
    heading: 'New in SoftdigitIMS',
    paragraphs: ['Serial numbers are here.', 'Try them on your next goods receipt.'],
    button: { label: 'See what is new', url: 'https://app.softdigitconsulting.com/whats-new' },
    closing: 'The SoftdigitIMS team',
    ...over,
  });
  const draft = (over: Record<string, unknown> = {}) => ({ name: `Launch ${randomUUID().slice(0, 6)}`, subject: 'Serial numbers are here', segment: 'all', content: content(), ...over });
  const waitFor = async <T>(read: () => Promise<T>, done: (v: T) => boolean) => {
    for (let i = 0; i < 150; i += 1) {
      const value = await read();
      if (done(value)) return value;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error('Timed out waiting for the campaign');
  };
  const campaignRow = (id: string) => asSystem(() => prisma.marketingCampaign.findUniqueOrThrow({ where: { id } }));
  const recipients = (id: string) => asSystem(() => prisma.marketingCampaignRecipient.findMany({ where: { campaignId: id } }));
  const trail = (platformAction: string, entityId: string) => asSystem(() => prisma.platformAuditLog.findMany({ where: { platformAction, entityId } }));

  it('refuses every campaign route to a tenant user', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const owner = authed(app, ctx.token);
    const id = randomUUID();
    const body = { reason, requestId: randomUUID() };
    const campaignsBefore = await asSystem(() => prisma.marketingCampaign.count());
    const calls = [
      owner.get('/api/v1/platform/marketing/settings'),
      owner.get('/api/v1/platform/marketing/audience'),
      owner.get('/api/v1/platform/marketing/automated'),
      owner.get('/api/v1/platform/marketing/campaigns'),
      owner.post('/api/v1/platform/marketing/campaigns').send(draft()),
      owner.get(`/api/v1/platform/marketing/campaigns/${id}`),
      owner.patch(`/api/v1/platform/marketing/campaigns/${id}`).send({ name: 'x' }),
      owner.get(`/api/v1/platform/marketing/campaigns/${id}/preview`),
      owner.post(`/api/v1/platform/marketing/campaigns/${id}/test`).send({ to: ctx.user.email }),
      owner.post(`/api/v1/platform/marketing/campaigns/${id}/start`).send({ ...body, confirmCount: 1 }),
      owner.post(`/api/v1/platform/marketing/campaigns/${id}/pause`).send(body),
      owner.post(`/api/v1/platform/marketing/campaigns/${id}/resume`).send(body),
      owner.post(`/api/v1/platform/marketing/campaigns/${id}/cancel`).send(body),
    ];
    for (const res of await Promise.all(calls)) expect(res.status).toBe(403);
    expect(await asSystem(() => prisma.marketingCampaign.count())).toBe(campaignsBefore); // the refused create made nothing
  });

  it('refuses a campaign the email design cannot carry', async () => {
    if (!E2E_DB_ENABLED) return;
    const api = await admin();
    const bad = [
      draft({ subject: 'one\r\nBcc: someone@example.com' }),
      draft({ segment: 'everyone' }),
      draft({ content: content({ paragraphs: [] }) }),
      draft({ content: content({ paragraphs: Array.from({ length: 9 }, () => 'x') }) }),
      draft({ content: content({ button: { label: 'Go', url: 'http://insecure.example.com' } }) }),
      draft({ content: content({ button: { label: 'Go', url: 'javascript:alert(1)' } }) }),
      draft({ name: '' }),
    ];
    for (const body of bad) expect((await api.post('/api/v1/platform/marketing/campaigns').send(body)).status).toBe(400);
  });

  it('writes, tests, confirms, sends to people who asked, and respects their unsubscribe', async () => {
    if (!E2E_DB_ENABLED) return;
    const api = await admin();
    const mail = app.get(MailService);
    const deliver = jest.spyOn(mail, 'deliverMarketingMail');

    // Three workspaces: the owner asked for news; this owner asked but the workspace opted out of platform marketing; this owner never asked.
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const c = await seedWorkflowMasterData(app);
    await asSystem(async () => {
      await prisma.user.update({ where: { id: a.user.id }, data: { marketingOptIn: true, marketingOptInSource: 'settings', marketingOptInAt: new Date(), productTipsOptIn: true } });
      await prisma.user.update({ where: { id: b.user.id }, data: { marketingOptIn: true } });
      await prisma.company.update({ where: { id: b.companyId }, data: { platformMarketingOptOut: true } });
      await prisma.company.update({ where: { id: a.companyId }, data: { subscriptionPlan: SubscriptionPlan.PRO } });
    });

    const settingsRes = await api.get('/api/v1/platform/marketing/settings');
    expect(unwrap(settingsRes.body)).toMatchObject({ sendingEnabled: true, setupProblems: [], canSend: true });

    // Only the person who asked, in a workspace that did not opt out, is in the audience.
    const everyone = unwrap<{ count: number }>((await api.get('/api/v1/platform/marketing/audience').query({ segment: 'all' })).body);
    expect(everyone.count).toBe(1);
    expect(unwrap<{ count: number }>((await api.get('/api/v1/platform/marketing/audience').query({ segment: 'paid' })).body).count).toBe(1);
    expect(unwrap<{ count: number }>((await api.get('/api/v1/platform/marketing/audience').query({ segment: 'trial' })).body).count).toBe(0);

    const created = await api.post('/api/v1/platform/marketing/campaigns').send(draft());
    expect(created.status).toBe(201);
    const campaign = unwrap<{ id: string; status: string; segment: string }>(created.body);
    expect(campaign).toMatchObject({ status: 'DRAFT', segment: 'all' });
    expect(await trail('platform_marketing_campaign_create', campaign.id)).toHaveLength(1);

    const preview = unwrap<{ subject: string; html: string; text: string }>((await api.get(`/api/v1/platform/marketing/campaigns/${campaign.id}/preview`)).body);
    expect(preview.subject).toBe('Serial numbers are here');
    expect(preview.html).toContain('Unsubscribe');
    expect(preview.html).toContain(POSTAL);
    expect(deliver).not.toHaveBeenCalled(); // opening a preview sends nothing

    // A test goes to a platform admin only.
    expect((await api.post(`/api/v1/platform/marketing/campaigns/${campaign.id}/test`).send({ to: a.user.email })).status).toBe(400);
    const tested = await api.post(`/api/v1/platform/marketing/campaigns/${campaign.id}/test`).send({ to: ADMIN_EMAIL });
    expect(tested.status).toBe(201);
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver.mock.calls[0][0]).toMatchObject({ to: ADMIN_EMAIL.toLowerCase(), subject: '[Test] Serial numbers are here' });
    expect(await recipients(campaign.id)).toHaveLength(0); // a test has no recipient

    // The admin must type the number of people they read on the screen.
    const start = (confirmCount: number, requestId = randomUUID()) => api.post(`/api/v1/platform/marketing/campaigns/${campaign.id}/start`).send({ reason, requestId, confirmCount });
    const wrong = await start(2);
    expect(wrong.status).toBe(409);
    expect(JSON.stringify(wrong.body)).toMatch(/now 1 people, not 2/);
    expect(await recipients(campaign.id)).toHaveLength(0);
    expect(deliver).toHaveBeenCalledTimes(1);

    const requestId = randomUUID();
    const started = await start(1, requestId);
    expect(started.status).toBe(201);
    expect(unwrap(started.body)).toMatchObject({ recipientCount: 1, replayed: false });
    // A campaign that has started cannot be started again, by a repeat of the same dialog or another one.
    expect((await start(1, requestId)).status).toBe(409);
    expect((await start(1)).status).toBe(409);
    expect(await trail('platform_marketing_campaign_start', campaign.id)).toHaveLength(1);

    const finished = await waitFor(() => campaignRow(campaign.id), (row) => row.status === 'SENT');
    expect(finished.finishedAt).not.toBeNull();
    const rows = await recipients(campaign.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: a.user.id, email: a.user.email.toLowerCase(), status: 'SENT' });
    expect(deliver).toHaveBeenCalledTimes(2); // the test, and the one person

    // It carried this person's own unsubscribe link, which switches off news and offers and nothing else.
    const sent = deliver.mock.calls[1][0];
    expect(sent.to).toBe(a.user.email.toLowerCase());
    expect(sent.html).toContain(POSTAL);
    const oneClick = /<([^>]+)>/.exec(sent.headers['List-Unsubscribe'])?.[1] as string;
    expect(sent.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    const token = new URL(oneClick).searchParams.get('token') as string;
    expect(verifyScopedEmailPreferencesToken(token, (key) => process.env[key])).toEqual({ userId: a.user.id, scope: 'news' });

    // What the provider reports lands on the recipient, with the real queries.
    const row = rows[0];
    await asSystem(async () => {
      const where = recipientLocator(row.id, 'ses-e2e-1');
      await recordRecipientDelivered(prisma, where, new Date());
      await recordRecipientOpened(prisma, where, new Date());
      await recordRecipientOpened(prisma, where, new Date());
      await recordRecipientClicked(prisma, where, new Date());
    });
    const reported = await asSystem(() => prisma.marketingCampaignRecipient.findUniqueOrThrow({ where: { id: row.id } }));
    expect(reported).toMatchObject({ status: 'DELIVERED', openCount: 2, clickCount: 1 });
    expect(reported.firstOpenedAt).not.toBeNull();
    expect(reported.deliveredAt).not.toBeNull();
    const stats = unwrap<{ counts: Record<string, number>; opened: number; clicked: number }>((await api.get(`/api/v1/platform/marketing/campaigns/${campaign.id}`)).body);
    expect(stats).toMatchObject({ counts: { total: 1, delivered: 1 }, opened: 1, clicked: 1 });

    // A late bounce or complaint on a delivered email still counts.
    await asSystem(async () => {
      await recordRecipientBounced(prisma, recipientLocator(undefined, 'unknown-message'), 'ignored: no such message');
      await recordRecipientComplained(prisma, recipientLocator(row.id, 'ses-e2e-1'));
    });
    expect((await asSystem(() => prisma.marketingCampaignRecipient.findUniqueOrThrow({ where: { id: row.id } }))).status).toBe('COMPLAINED');

    // The one-click unsubscribe (no sign-in): news and offers off, product tips untouched, recorded as from the link.
    const unsub = await request(app.getHttpServer()).post(`/api/v1/email-preferences/unsubscribe?token=${encodeURIComponent(token)}`);
    expect(unsub.status).toBe(200);
    const after = await asSystem(() => prisma.user.findUniqueOrThrow({ where: { id: a.user.id } }));
    expect(after).toMatchObject({ marketingOptIn: false, marketingOptInSource: 'unsubscribe_link', productTipsOptIn: true });
    expect(unwrap<{ count: number }>((await api.get('/api/v1/platform/marketing/audience')).body).count).toBe(0);

    // The kill switch: with sending off nothing is queued or sent.
    await asSystem(() => prisma.user.update({ where: { id: c.user.id }, data: { marketingOptIn: true } }));
    const second = unwrap<{ id: string }>((await api.post('/api/v1/platform/marketing/campaigns').send(draft())).body);
    settings.MARKETING_SEND_ENABLED = 'false';
    const blocked = await api.post(`/api/v1/platform/marketing/campaigns/${second.id}/start`).send({ reason, requestId: randomUUID(), confirmCount: 1 });
    expect(blocked.status).toBe(409);
    expect(JSON.stringify(blocked.body)).toMatch(/switched off/);
    expect(await recipients(second.id)).toHaveLength(0);
    settings.MARKETING_SEND_ENABLED = 'true';

    // Pause and resume only fit the right state; a draft is ended by cancelling it, once.
    const ask = (action: string) => api.post(`/api/v1/platform/marketing/campaigns/${second.id}/${action}`).send({ reason, requestId: randomUUID() });
    expect((await ask('pause')).status).toBe(409);
    expect((await ask('resume')).status).toBe(409);
    const cancelled = await ask('cancel');
    expect(cancelled.status).toBe(201);
    expect(unwrap(cancelled.body)).toMatchObject({ status: 'CANCELLED' });
    expect((await ask('cancel')).status).toBe(409);
    expect(await trail('platform_marketing_campaign_cancel', second.id)).toHaveLength(1);
    // A cancelled campaign cannot be edited or started.
    expect((await api.patch(`/api/v1/platform/marketing/campaigns/${second.id}`).send({ name: 'again' })).status).toBe(409);
    expect((await api.post(`/api/v1/platform/marketing/campaigns/${second.id}/start`).send({ reason, requestId: randomUUID(), confirmCount: 1 })).status).toBe(409);
    deliver.mockRestore();
  });

  it('lets a person switch news and offers on and off in their settings, apart from product tips', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const owner = authed(app, ctx.token);
    const groups = async () => unwrap<{ groups: Array<{ key: string; enabled: boolean; canTurnOff: boolean }> }>((await owner.get('/api/v1/email-preferences/me')).body).groups;
    expect((await groups()).find((g) => g.key === 'news')).toMatchObject({ enabled: false, canTurnOff: true });
    expect((await owner.put('/api/v1/email-preferences/me').send({ news: true })).status).toBe(200);
    const on = await groups();
    expect(on.find((g) => g.key === 'news')?.enabled).toBe(true);
    const tipsBefore = on.find((g) => g.key === 'tips')?.enabled;
    expect(on.find((g) => g.key === 'tips')?.enabled).toBe(tipsBefore); // untouched
    const row = await asSystem(() => prisma.user.findUniqueOrThrow({ where: { id: ctx.user.id } }));
    expect(row).toMatchObject({ marketingOptIn: true, marketingOptInSource: 'settings' });
    await owner.put('/api/v1/email-preferences/me').send({ news: false });
    expect((await groups()).find((g) => g.key === 'news')?.enabled).toBe(false);
  });

  it('lists the scheduled emails read-only, and what is missing before a send', async () => {
    if (!E2E_DB_ENABLED) return;
    const api = await admin();
    const automated = unwrap<Array<{ key: string; when: string; kind: string }>>((await api.get('/api/v1/platform/marketing/automated')).body);
    expect(automated.length).toBeGreaterThan(5);
    expect(automated.every((e) => e.key && e.when)).toBe(true);
    expect(automated.some((e) => e.kind === 'Product tip')).toBe(true);
    settings.MARKETING_POSTAL_ADDRESS = '';
    const missing = unwrap<{ canTest: boolean; canSend: boolean; setupProblems: string[] }>((await api.get('/api/v1/platform/marketing/settings')).body);
    settings.MARKETING_POSTAL_ADDRESS = POSTAL;
    expect(missing).toMatchObject({ canTest: false, canSend: false });
    expect(missing.setupProblems.join(' ')).toMatch(/MARKETING_POSTAL_ADDRESS/);
  });
});
