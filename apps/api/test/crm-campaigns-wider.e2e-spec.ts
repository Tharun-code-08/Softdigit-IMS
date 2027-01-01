import { randomUUID } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import type { Queue } from 'bullmq';
import request = require('supertest');
import { stoppedInCrm } from '../src/common/contact/crm-stops';
import { MailRefusedError } from '../src/common/mail/mail-failure';
import { MailService } from '../src/common/mail/mail.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { TenantBackupService } from '../src/modules/backup/tenant-backup.service';
import { CAMPAIGN_LIMITS } from '../src/modules/crm/campaigns/campaign-limits';
import { CampaignSender } from '../src/modules/crm/campaigns/campaign-sender.service';
import { CAMPAIGN_QUEUE } from '../src/modules/crm/campaigns/campaign.jobs';
import { ContactPermissionService } from '../src/modules/crm/contact/contact-permission.service';
import { OfferMailService } from '../src/modules/crm/email/offer-mail.service';
import { EmailCaptureService } from '../src/modules/crm/inbox/email-capture.service';
import { findOrMakePerson } from '../src/modules/crm/people/same-person';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { EmailSenderService } from '../src/modules/email-senders/email-sender.service';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

const ON = { ...STARTER_SETUP.features, inbox: true, email: true, campaigns: true, leadCampaigns: true, emailCampaigns: true };
const ALWAYS = { days: [0, 1, 2, 3, 4, 5, 6], from: '00:00', to: '23:59', holidays: [] };
const HOUR = 3_600_000;

/** Campaigns to open leads, by email and at a chosen time (#1175). No mail is really sent. */
describe('wider campaigns (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let priya: Person;
  let text: string;
  let mode = 'own_domain';
  const sent: Json[] = [];
  const next: (() => Promise<never>)[] = [];
  const limits = { ...CAMPAIGN_LIMITS };
  jest.setTimeout(240_000);

  const db = <T>(work: () => Promise<T>, companyId = crm.owner.companyId) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  const owner = (method: 'get' | 'post' | 'patch' | 'delete', path: string, status = 200, body?: Json) => crm.call(crm.owner.token, method, `/crm${path}`, status, body);
  const round = (now = new Date()) => app.get(CampaignSender, { strict: false }).company(crm.owner.companyId, now);
  const address = (name: string) => `${name.toLowerCase().replace(/[^a-z]/g, '')}-${randomUUID().slice(0, 8)}@example.com`;
  const says = (value: string, given: boolean) => db(async () => {
    const channel = value.includes('@') ? ('EMAIL' as const) : ('WHATSAPP' as const);
    const personId = await crm.prisma.$transaction((tx) => findOrMakePerson(tx, crm.owner.companyId, [{ kind: channel === 'EMAIL' ? 'EMAIL' : 'PHONE', value }]));
    await app.get(ContactPermissionService, { strict: false }).record(crm.prisma, { companyId: crm.owner.companyId, shopId: crm.shopA, personId, actorId: null }, [{ channel, purpose: 'PROMOTION' }], { given, basis: 'PERMISSION', text: 'Test', source: 'Test' });
  });
  /** An open lead of one city who agreed to offers by email, unless `agreed` is false. */
  const lead = async (name: string, city: string, agreed = true, more: Json = {}) => {
    const email = address(name);
    const made = await crm.lead(priya.token, { name, city, email, ...more });
    if (agreed) await says(email, true);
    return { id: made.id as string, contactId: made.contactId as string, email, name };
  };
  const campaign = async (city: string, more: Json = {}) => {
    const group = await owner('post', '/segments', 201, { name: city, shopId: crm.shopA, definition: { of: 'leads', all: [{ kind: 'city', anyOf: [city] }] } });
    return owner('post', '/campaigns', 201, { name: `To ${city}`, shopId: crm.shopA, segmentId: group.id, channel: 'EMAIL', emailTemplateId: text, ...more });
  };
  const approve = async (id: string, status = 200) => {
    const { people, cost } = await owner('get', `/campaigns/${id}/preview`);
    return owner('post', `/campaigns/${id}/approve`, status, { people, cost });
  };
  const result = (id: string) => owner('get', `/campaigns/${id}/result`);
  const to = (email: string) => sent.filter((one) => one.to === email);
  const linkOf = (mail: Json) => `/api/v1${/<https:\/\/api\.shop\.test\/api\/v1([^>]+)>/.exec(mail.headers['List-Unsubscribe'])![1]}`;

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    await app.get<Queue>(getQueueToken(CAMPAIGN_QUEUE), { strict: false }).pause();
    jest.spyOn(app.get(MailService, { strict: false }), 'sendTenantMail').mockImplementation(async (_company, args) => {
      const refuse = next.shift();
      if (refuse) await refuse();
      const providerMessageId = randomUUID();
      sent.push({ ...args, providerMessageId });
      return { messageId: `<${providerMessageId}@out.test>`, providerMessageId, to: args.to, from: 'shop@mail.test', accepted: [args.to], rejected: [] } as never;
    });
    jest.spyOn(app.get(EmailSenderService, { strict: false }), 'resolveBusinessSender').mockImplementation(async () => ({ mode }) as never);
    jest.spyOn(app.get(OfferMailService, { strict: false }), 'base').mockReturnValue('https://api.shop.test');
    crm = await crmCompany(app);
    priya = await crm.person('Priya');
    await crm.publish({ features: ON, workingHours: ALWAYS });
    text = (await owner('post', '/email-templates', 201, { name: 'Offer', subject: 'For {{name}}', body: 'Dear {{name}},\nthere is an offer at {{shop}}.' })).id;
  });
  beforeEach(async () => {
    if (!E2E_DB_ENABLED) return;
    Object.assign(CAMPAIGN_LIMITS, limits);
    next.length = 0;
    mode = 'own_domain';
    await crm.publish({ features: ON, workingHours: ALWAYS, emailOffers: { aDay: 1000 } });
  });
  afterAll(async () => {
    Object.assign(CAMPAIGN_LIMITS, limits);
    if (!app) return;
    await app.get<Queue>(getQueueToken(CAMPAIGN_QUEUE), { strict: false }).resume();
    await app.close();
  });

  it('goes to open leads who agreed to offers by email, and names why the others get nothing', async () => {
    if (!E2E_DB_ENABLED) return;
    const [asha, closed, not, stopped, bounced] = [await lead('Asha', 'Mailham'), await lead('Closed', 'Mailham'), await lead('Not Asked', 'mailham', false), await lead('Stopped', 'Mailham'), await lead('Bounced', 'Mailham')];
    await crm.lead(priya.token, { name: 'No Email', city: 'Mailham' });
    await crm.call(priya.token, 'post', `/crm/leads/${closed.id}/status`, 200, { statusKey: 'lost', reason: 'Too dear' });
    await says(stopped.email, false);
    await db(() => crm.prisma.companyEmailSuppression.create({ data: { companyId: crm.owner.companyId, email: bounced.email, reason: 'BOUNCE' } }));
    const made = await campaign('Mailham');
    expect(await owner('get', `/campaigns/${made.id}/preview`)).toMatchObject({ customers: 5, people: 1, cost: null, problem: null, first: ['Asha'], without: { noNumber: 1, notAsked: 1, stopped: 1, cameBack: 1 } });
    await approve(made.id);
    await round();
    await round();
    expect(to(asha.email)).toMatchObject([{ subject: 'For Asha', headers: { 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } }]);
    expect(to(asha.email)[0]!.text).toMatch(/^Dear Asha,\nthere is an offer at .+\n\n--\nYou get this because you agreed to offers from .+ by email\.\nNo more of these emails: https:\/\/api\.shop\.test\//);
    for (const one of [closed, not, stopped, bounced]) expect(to(one.email)).toEqual([]);
    expect(await result(made.id)).toMatchObject({ campaign: { state: 'DONE', channel: 'EMAIL', email: { subject: 'For {{name}}' } }, people: { sent: 1 }, toLeads: true, became: 0 });

    // It came back later: the result says so, and no later campaign writes there.
    await db(() => crm.prisma.companyEmailSuppression.create({ data: { companyId: crm.owner.companyId, email: asha.email, reason: 'COMPLAINT', providerMessageId: to(asha.email)[0]!.providerMessageId } }));
    expect((await result(made.id)).people).toMatchObject({ cameBack: 1 });
    expect(await owner('post', '/segments/count', 200, { shopId: crm.shopA, channel: 'EMAIL', definition: { of: 'leads', all: [{ kind: 'city', anyOf: ['Mailham'] }] } })).toMatchObject({ people: 0, without: { cameBack: 2 } });
  });

  it('stops for good with the link in the mail, without signing in; opening it changes nothing, and bills still go', async () => {
    if (!E2E_DB_ENABLED) return;
    const [nila, other] = [await lead('Nila', 'Linkton'), await lead('Other', 'Linkton')];
    const made = await campaign('Linkton');
    await approve(made.id);
    CAMPAIGN_LIMITS.perRound = 1;
    await round();
    const first = [...to(nila.email), ...to(other.email)][0]!;
    const [told, waiting] = first.to === nila.email ? [nila, other] : [other, nila];
    const web = request(app.getHttpServer());
    const count = () => db(() => crm.prisma.crmContactPermission.count({ where: { companyId: crm.owner.companyId, contactPoint: { value: told.email }, given: false } }));
    expect((await web.get(linkOf(first))).text).toContain('Stop these emails');
    expect(await count()).toBe(0);
    expect((await web.post(linkOf(first)).type('form').send('List-Unsubscribe=One-Click')).status).toBe(200);
    await web.post(linkOf(first));
    expect(await count()).toBe(1);
    expect((await web.post(linkOf(first).slice(0, -3))).status).toBe(404);
    expect((await result(made.id)).people).toMatchObject({ stopped: 1 });
    // A stop to offers is no stop to bills and reminders.
    expect(await db(() => stoppedInCrm(crm.prisma, crm.owner.companyId, 'EMAIL', told.email))).toBe(false);

    // The other one says stop while they wait on the list.
    await says(waiting.email, false);
    await round();
    await round();
    expect(to(waiting.email)).toEqual([]);
    expect(await result(made.id)).toMatchObject({ campaign: { state: 'DONE' }, reasons: [{ note: 'Asked for no more messages', people: 1 }] });
    const again = await campaign('Linkton');
    expect(await owner('get', `/campaigns/${again.id}/preview`)).toMatchObject({ people: 0, without: { stopped: 2 }, problem: 'Nobody in this group agreed to offers by email' });
  });

  it('starts at the chosen time, inside working hours and the daily limit, and can be stopped before', async () => {
    if (!E2E_DB_ENABLED) return;
    const all = [await lead('One', 'Laterby'), await lead('Two', 'Laterby'), await lead('Three', 'Laterby')];
    const startAt = new Date(Date.now() + 24 * HOUR).toISOString();
    await owner('post', '/campaigns', 400, { ...(await campaignBody('Laterby')), startAt: new Date(Date.now() + 200 * 24 * HOUR).toISOString() });
    const made = await campaign('Laterby', { startAt });
    expect(await approve(made.id)).toMatchObject({ state: 'SCHEDULED', startAt, people: 3 });
    await round();
    expect(all.flatMap((one) => to(one.email))).toEqual([]);
    expect(await owner('post', `/campaigns/${made.id}/stop`)).toMatchObject({ state: 'STOPPED' });
    expect(await owner('post', `/campaigns/${made.id}/restart`)).toMatchObject({ state: 'SCHEDULED' });

    const then = new Date(Date.now() + 25 * HOUR);
    const closed = { ...ALWAYS, holidays: [0, 1, 2].map((ahead) => new Date(Date.now() + (ahead * 24 + 5.5) * HOUR).toISOString().slice(0, 10)) };
    await crm.publish({ features: ON, workingHours: closed });
    await round(then);
    expect(all.flatMap((one) => to(one.email))).toEqual([]);
    // One of them buys meanwhile: an offer to a lead is not for a customer.
    await crm.call(priya.token, 'post', `/crm/leads/${all[0]!.id}/convert`, 200, {});
    const today = await db(() => app.get(OfferMailService, { strict: false }).sentToday(crm.owner.companyId, new Date()));
    await crm.publish({ features: ON, workingHours: ALWAYS, emailOffers: { aDay: today + 1 } });
    // The day counts from now, where the other mails of today were sent.
    await db(() => crm.prisma.crmCampaign.update({ where: { id: made.id }, data: { startAt: new Date(Date.now() - 1_000) } }));
    await round();
    await round();
    expect(all.flatMap((one) => to(one.email))).toHaveLength(1);
    expect((await result(made.id)).campaign.state).toBe('RUNNING');
    await crm.publish({ features: ON, workingHours: ALWAYS, emailOffers: { aDay: 1000 } });
    await round();
    await round();
    expect(to(all[0]!.email)).toEqual([]);
    expect(await result(made.id)).toMatchObject({ campaign: { state: 'DONE' }, people: { sent: 2, skipped: 1 }, reasons: [{ note: 'The lead is not open any more', people: 1 }] });
  });

  const campaignBody = async (city: string) => {
    const group = await owner('post', '/segments', 201, { name: city, shopId: crm.shopA, definition: { of: 'leads', all: [{ kind: 'city', anyOf: [city] }] } });
    return { name: 'X', shopId: crm.shopA, segmentId: group.id, channel: 'EMAIL', emailTemplateId: text };
  };

  it('goes only from the shop\'s own address, and takes a refusal for what it is', async () => {
    if (!E2E_DB_ENABLED) return;
    const all = [await lead('Ravi', 'Refuseby'), await lead('Sita', 'Refuseby'), await lead('Tara', 'Refuseby')];
    const made = await campaign('Refuseby');
    for (const no of ['platform_relay', 'workspace_address']) {
      mode = no;
      expect((await owner('get', `/campaigns/${made.id}/preview`)).problem).toMatch(/only from your own email address/);
    }
    await owner('post', `/campaigns/${made.id}/approve`, 400, { people: 3, cost: null });
    mode = 'tenant_smtp';
    await approve(made.id);
    // One address is wrong; then the limit of the day at the mail provider is reached; then the sender is paused.
    next.push(async () => { throw Object.assign(new Error('No such user'), { responseCode: 550, response: '550 5.1.1 No such user' }); }, async () => { throw new MailRefusedError('CAP_REACHED', 'Enough for today'); });
    await round();
    expect((await result(made.id))).toMatchObject({ campaign: { state: 'RUNNING' }, people: { failed: 1, waiting: 2, sent: 0 } });
    next.push(async () => { throw new MailRefusedError('PAUSED', 'Sending is paused'); });
    await round();
    expect((await result(made.id))).toMatchObject({ campaign: { state: 'STOPPED', stopReason: 'Email: Sending is paused' }, people: { failed: 1, waiting: 2 } });
    await owner('post', `/campaigns/${made.id}/restart`);
    // No answer at all: it may have gone, so it is not sent again.
    next.push(async () => { throw new Error('socket hang up'); });
    await round();
    await round();
    await round();
    expect(await result(made.id)).toMatchObject({ campaign: { state: 'DONE' }, people: { failed: 1, unknown: 1, sent: 1 } });
    expect(all.flatMap((one) => to(one.email))).toHaveLength(1);
    // The address that does not exist is left out from now on.
    expect(await owner('post', '/segments/count', 200, { shopId: crm.shopA, channel: 'EMAIL', definition: { of: 'leads', all: [{ kind: 'city', anyOf: ['Refuseby'] }] } })).toMatchObject({ people: 2, without: { cameBack: 1 } });
  });

  it('an answer comes into the chat of the lead it was sent to, and counts as one', async () => {
    if (!E2E_DB_ENABLED) return;
    const uma = await lead('Uma', 'Answerby');
    const made = await campaign('Answerby');
    await approve(made.id);
    await round();
    const now = new Date();
    await db(async () => {
      const thread = await crm.prisma.mailThread.create({ data: { companyId: crm.owner.companyId, subject: 'For Uma', subjectKey: 'for uma', counterpartyEmail: uma.email, lastMessageAt: now } });
      await crm.prisma.mailMessage.create({ data: { companyId: crm.owner.companyId, threadId: thread.id, direction: 'INBOUND', providerMessageId: randomUUID(), fromEmail: uma.email, fromName: 'Uma', toEmails: ['acme@mail.test'], subject: 'Re: For Uma', textBody: 'Yes please', receivedAt: now } });
    });
    await app.get(EmailCaptureService, { strict: false }).sweep(new Date(Date.now() + 3 * 60_000));
    const chat = (await crm.call(priya.token, 'get', '/crm/inbox?q=Uma', 200)).items[0];
    expect(chat).toMatchObject({ channel: 'EMAIL', shop: { id: crm.shopA }, lead: { id: uma.id }, owner: { id: priya.id } });
    expect((await result(made.id)).people).toMatchObject({ answered: 1 });
  });

  it('is shut for who may not, and while it is switched off', async () => {
    if (!E2E_DB_ENABLED) return;
    const body = await campaignBody('Shutby');
    await crm.call(priya.token, 'post', '/crm/campaigns', 403, body);
    const made = await owner('post', '/campaigns', 201, body);
    await owner('post', '/segments', 400, { name: 'x', shopId: crm.shopA, definition: { of: 'leads', all: [{ kind: 'budget', atLeast: 1 }] } });
    await owner('post', '/campaigns', 404, { ...body, emailTemplateId: randomUUID() });
    const odd = (await owner('post', '/email-templates', 201, { name: 'Odd', subject: 'About {{need}}', body: 'x' })).id;
    await owner('post', '/campaigns', 400, { ...body, emailTemplateId: odd });
    await crm.publish({ features: { ...ON, emailCampaigns: false, leadCampaigns: false } });
    expect(await owner('post', '/campaigns', 403, body)).toMatchObject({ code: 'CRM_FEATURE_OFF', message: expect.stringContaining('Offers by email') });
    expect(await owner('post', '/segments', 403, { name: 'x', shopId: crm.shopA, definition: { of: 'leads', all: [] } })).toMatchObject({ code: 'CRM_FEATURE_OFF', message: expect.stringContaining('leads') });
    await owner('post', `/campaigns/${made.id}/approve`, 400, { people: 1, cost: null });
  });

  it('comes back stopped from a backup, and loses who was deleted', async () => {
    if (!E2E_DB_ENABLED) return;
    const [stays, goes] = [await lead('Stays', 'Backby'), await lead('Goes', 'Backby')];
    const made = await campaign('Backby', { startAt: new Date(Date.now() + 48 * HOUR).toISOString() });
    await approve(made.id);
    const backups = app.get(TenantBackupService, { strict: false });
    const file = backups.parseBackupBuffer(backups.serializeBackup(await db(() => backups.exportCompany(crm.owner.companyId))));
    await owner('post', `/people/${goes.contactId}/erase`, 200, { askedBy: 'PERSON', confirmed: true });
    const rows = await db(() => crm.prisma.crmCampaignRecipient.findMany({ where: { campaignId: made.id } }));
    expect(rows.map((one) => one.address).filter((one) => one.includes('@'))).toEqual([stays.email]);

    const tag = randomUUID().slice(0, 8);
    const target = (await TenantContext.runWithSystemAccess(async () => await crm.prisma.company.create({ data: { companyCode: `RST-${tag}`, companyName: `Restored ${tag}`, isActive: false, subscriptionPlan: 'PLUS', subscriptionStatus: 'ACTIVE', billingCycle: 'YEARLY' } }))).id;
    await db(() => backups.applyTenantReplace(target, { ...file, shops: file.shops.map((shop, i) => ({ ...shop, shopNumber: `RST-${i}-${tag}` })) }, crm.owner.user.id), target);
    const copy = await db(() => crm.prisma.crmCampaign.findFirstOrThrow({ where: { companyId: target, name: 'To Backby' }, include: { recipients: { include: { lead: true } }, emailTemplate: true } }), target);
    expect(copy).toMatchObject({ state: 'STOPPED', channel: 'EMAIL', subject: 'For {{name}}', emailTemplate: { companyId: target }, recipients: [{ address: stays.email, state: 'SKIPPED', lead: { companyId: target } }] });
  });
});
