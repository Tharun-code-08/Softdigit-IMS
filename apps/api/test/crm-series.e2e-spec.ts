import { randomUUID } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import type { Queue } from 'bullmq';
import request = require('supertest');
import { encryptSecret, getSmtpCredentialsKey } from '../src/common/crypto/secret-cipher';
import { MailService } from '../src/common/mail/mail.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { Automation, Step } from '../src/modules/crm/automations/automation.schema';
import { AutomationTriggers } from '../src/modules/crm/automations/automation-triggers.service';
import { AUTOMATION_QUEUE } from '../src/modules/crm/automations/automation.jobs';
import { ContactPermissionService } from '../src/modules/crm/contact/contact-permission.service';
import { OfferMailService } from '../src/modules/crm/email/offer-mail.service';
import { EmailCaptureService } from '../src/modules/crm/inbox/email-capture.service';
import { TemplatesService } from '../src/modules/crm/inbox/templates.service';
import { findOrMakePerson } from '../src/modules/crm/people/same-person';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { EmailSenderService } from '../src/modules/email-senders/email-sender.service';
import { MetaGraphClient } from '../src/modules/whatsapp-business/meta-graph.client';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

const digits = (length: number) => String(Math.floor(Math.random() * 10 ** length)).padStart(length, '0');
const ON = { ...STARTER_SETUP.features, automations: true, inbox: true, email: true, emailCampaigns: true, automationEmails: true, series: true, visits: true };
const DAY = 86_400_000;
const wait: Step = { kind: 'wait', minutes: 1440, workingHours: false };
const label = (text: string): Step => ({ kind: 'do', action: 'label', label: text });

/** A few steps that staff start for one lead, and the email step of automations (#1175). Nothing is really sent. */
describe('series (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let [priya, arun] = [] as unknown as Person[];
  let whatsapp: string;
  let mail: string;
  const mails: Json[] = [];
  const messages: string[] = [];
  const saved: Record<string, string | undefined> = {};
  jest.setTimeout(240_000);

  const db = <T>(work: () => Promise<T>) => TenantContext.run({ companyId: crm.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  const as = (who: { token: string }, method: 'get' | 'post', path: string, status = 200, body?: Json) => crm.call(who.token, method, `/crm${path}`, status, body);
  const tick = (later = 0) => app.get(AutomationTriggers, { strict: false }).company(crm.owner.companyId, new Date(Date.now() + later));
  const series = (key: string, steps: Step[], more: Partial<Automation> = {}): Automation => ({ key, name: key, active: true, trigger: { type: 'by_hand', to: '' }, when: [], steps, activeSince: null, ...more });
  const email = (purpose: 'PROMOTION' | 'SERVICE' = 'PROMOTION'): Step => ({ kind: 'do', action: 'email', templateId: mail, purpose });
  const publish = (automations: Automation[], features: Json = ON) => crm.publish({ features: features as typeof ON, automations, emailOffers: { aDay: 1000 } });
  const agree = (value: string, purpose: 'PROMOTION' | 'SERVICE', given = true) => db(async () => {
    const mailTo = value.includes('@');
    const personId = await crm.prisma.$transaction((tx) => findOrMakePerson(tx, crm.owner.companyId, [{ kind: mailTo ? 'EMAIL' : 'PHONE', value }]));
    await app.get(ContactPermissionService, { strict: false }).record(crm.prisma, { companyId: crm.owner.companyId, shopId: crm.shopA, personId, actorId: null }, [{ channel: mailTo ? 'EMAIL' : 'WHATSAPP', purpose }], { given, basis: 'PERMISSION', text: 'Test', source: 'Test' });
  });
  /** A lead of Priya who agreed to offers by email. */
  const lead = async (more: Json = {}) => {
    const address = `buyer-${randomUUID().slice(0, 8)}@example.com`;
    const phone = `9${digits(9)}`;
    const made = await crm.lead(priya.token, { name: 'Ravi Kumar', email: address, phone, ...more });
    await agree(address, 'PROMOTION');
    return { id: made.id as string, email: address, phone };
  };
  const start = (leadId: string, key: string, status = 200) => as(priya, 'post', `/leads/${leadId}/series`, status, { key });
  const run = async (leadId: string, id: string): Promise<Json> => (await as(priya, 'get', `/leads/${leadId}/automation-runs`)).find((one: Json) => one.id === id);
  const sentTo = (address: string) => mails.filter((one) => one.to === address);
  const labels = async (id: string) => (await db(() => crm.prisma.crmLead.findUniqueOrThrow({ where: { id } }))).labels;

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    saved.SMTP_CREDENTIALS_KEY = process.env.SMTP_CREDENTIALS_KEY;
    process.env.SMTP_CREDENTIALS_KEY = 'e2e-credentials-key-for-series';
    app = await createE2eApp();
    await app.get<Queue>(getQueueToken(AUTOMATION_QUEUE), { strict: false }).pause();
    jest.spyOn(app.get(MailService, { strict: false }), 'sendTenantMail').mockImplementation(async (_company, args) => {
      mails.push(args);
      return { messageId: `<${randomUUID()}@out.test>`, providerMessageId: randomUUID(), to: args.to, from: 'shop@mail.test', accepted: [args.to], rejected: [] } as never;
    });
    jest.spyOn(app.get(EmailSenderService, { strict: false }), 'resolveBusinessSender').mockImplementation(async () => ({ mode: 'own_domain' }) as never);
    jest.spyOn(app.get(OfferMailService, { strict: false }), 'base').mockReturnValue('https://api.shop.test');
    jest.spyOn(app.get(MetaGraphClient, { strict: false }), 'sendTemplate').mockImplementation(async (_n, _t, address) => { messages.push(address); return `wamid.x-${randomUUID()}`; });
    jest.spyOn(app.get(TemplatesService, { strict: false }), 'asOfNow').mockImplementation(async (row) => row);
    crm = await crmCompany(app);
    [priya, arun] = [await crm.person('Priya'), await crm.person('Arun')];
    const number = `11${digits(13)}`;
    const companyId = crm.owner.companyId;
    whatsapp = await db(async () => {
      await crm.prisma.channelAccount.create({ data: { companyId, channel: 'WHATSAPP', provider: 'meta', businessAccountId: `waba-${number}`, phoneNumberId: number, displayPhone: '+91 90000 00000', verifiedName: 'E2E', accessToken: encryptSecret('own-token', getSmtpCredentialsKey()), status: 'ACTIVE' } });
      return (await crm.prisma.crmWaTemplate.create({ data: { companyId, wabaId: `waba-${number}`, title: 'Hello', name: `hello_${digits(6)}`, language: 'en', category: 'UTILITY', body: 'Any news?', status: 'APPROVED' } })).id;
    });
    await crm.publish({ features: ON });
    mail = (await as(crm.owner, 'post', '/email-templates', 201, { name: 'Reminder', subject: 'About {{need}}', body: 'Dear {{name}}, {{staff}} here.' })).id;
  });
  afterAll(async () => {
    if (saved.SMTP_CREDENTIALS_KEY === undefined) delete process.env.SMTP_CREDENTIALS_KEY; else process.env.SMTP_CREDENTIALS_KEY = saved.SMTP_CREDENTIALS_KEY;
    if (!app) return;
    await app.get<Queue>(getQueueToken(AUTOMATION_QUEUE), { strict: false }).resume();
    await app.close();
  });

  it('is started by staff for a lead they may see, once at a time, and by nothing else', async () => {
    if (!E2E_DB_ENABLED) return;
    await publish([series('gentle', [email(), wait, label('second')]), series('resting', [label('x')], { active: false }), series('salem', [label('x')], { when: [{ field: 'city', is: 'equals', value: 'Salem' }] }), { ...series('usual', [label('by itself')]), trigger: { type: 'lead_created', to: '' } }]);
    const ravi = await lead();
    await as(arun, 'post', `/leads/${ravi.id}/series`, 404, { key: 'gentle' });
    const begun = await start(ravi.id, 'gentle');
    expect(begun).toMatchObject({ name: 'gentle', state: 'WAITING', steps: [{ what: 'email', state: 'DONE', note: 'Email: About 20 chairs' }, { what: 'wait' }] });
    expect(await start(ravi.id, 'gentle', 409)).toMatchObject({ code: 'IN_SERIES' });
    for (const key of ['resting', 'usual', 'nothing']) await start(ravi.id, key, 404);
    await start(ravi.id, 'salem', 400);
    // Nobody is put into one by the sweep.
    const other = await lead();
    await tick();
    expect((await as(priya, 'get', `/leads/${other.id}/automation-runs`)).map((one: Json) => one.automationKey)).toEqual(['usual']);

    // The mail stands in the chat and the history, like one that staff wrote, and can be stopped with its link.
    expect(sentTo(ravi.email)).toMatchObject([{ subject: 'About 20 chairs', text: expect.stringMatching(/^Dear Ravi Kumar, Priya here\.\n\n--\n/), headers: { 'List-Unsubscribe': expect.any(String) } }]);
    expect((await as(priya, 'get', `/leads/${ravi.id}`)).timeline.find((one: Json) => one.type === 'EMAIL')).toMatchObject({ rule: 'Automation: gentle', by: null });
    const chat = (await as(priya, 'get', `/inbox?q=${ravi.email.slice(0, 14)}`)).items[0] ?? (await as(priya, 'get', '/inbox')).items.find((one: Json) => one.lead?.id === ravi.id);
    expect(chat).toMatchObject({ channel: 'EMAIL', lead: { id: ravi.id } });
    expect(JSON.stringify(await as(priya, 'get', `/inbox/${chat.id}`))).not.toContain('mail-stop');

    await tick(DAY + 60_000);
    expect(await run(ravi.id, begun.id)).toMatchObject({ state: 'DONE', reason: null });
    expect(await labels(ravi.id)).toContain('second');
  });

  it('gets no further step after the person answered, also by an email that knows no lead', async () => {
    if (!E2E_DB_ENABLED) return;
    await publish([series('gentle', [label('first'), wait, email(), label('never')])]);
    const ravi = await lead();
    const begun = await start(ravi.id, 'gentle');
    expect(begun.state).toBe('WAITING');
    // A date as people write it.
    expect((await run(ravi.id, begun.id)).steps.find((one: Json) => one.what === 'wait').note).toMatch(/^Waits until [A-Z][a-z]+day, \d/);
    await db(async () => {
      const thread = await crm.prisma.mailThread.create({ data: { companyId: crm.owner.companyId, subject: 'Chairs', subjectKey: 'chairs', counterpartyEmail: ravi.email, lastMessageAt: new Date() } });
      await crm.prisma.mailMessage.create({ data: { companyId: crm.owner.companyId, threadId: thread.id, direction: 'INBOUND', providerMessageId: randomUUID(), fromEmail: ravi.email, toEmails: ['acme@mail.test'], subject: 'Chairs', textBody: 'Call me', receivedAt: new Date() } });
    });
    await app.get(EmailCaptureService, { strict: false }).sweep(new Date(Date.now() + 3 * 60_000));
    // It waits in the company list, without the lead. The series still knows who it is, and ends at once.
    expect(await db(() => crm.prisma.crmPeriod.findFirstOrThrow({ where: { conversation: { address: ravi.email } } }))).toMatchObject({ leadId: null, shopId: null });
    await tick(1_000);
    expect(await run(ravi.id, begun.id)).toMatchObject({ state: 'DONE', reason: 'They answered' });
    await tick(DAY + 60_000);
    expect(sentTo(ravi.email)).toEqual([]);
    expect(await labels(ravi.id)).toEqual(['first']);

    const spoken = await lead();
    const second = await start(spoken.id, 'gentle');
    await as(priya, 'post', `/leads/${spoken.id}/calls`, 200, { outcome: 'NO_ANSWER' });
    await tick(1_000);
    expect((await run(spoken.id, second.id)).state).toBe('WAITING');
    await as(priya, 'post', `/leads/${spoken.id}/calls`, 200, { outcome: 'INTERESTED' });
    await tick(DAY + 60_000);
    expect(await run(spoken.id, second.id)).toMatchObject({ state: 'DONE', reason: 'Somebody talked to them' });

    const seen = await lead();
    const third = await start(seen.id, 'gentle');
    const visit = await as(priya, 'post', '/visits', 201, { onDay: new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10), leadId: seen.id });
    await as(priya, 'post', `/visits/${visit.id}/check-in`, 200, {});
    await as(priya, 'post', `/visits/${visit.id}/check-out`, 200, { met: true });
    await tick(DAY + 60_000);
    expect(await run(seen.id, third.id)).toMatchObject({ state: 'DONE', reason: 'Somebody met them' });
    expect(sentTo(seen.email)).toEqual([]);
  });

  it('ends when the lead is closed without a call', async () => {
    if (!E2E_DB_ENABLED) return;
    await publish([series('gentle', [label('first'), wait, email()])]);
    const ravi = await lead();
    const begun = await start(ravi.id, 'gentle');
    await as(priya, 'post', `/leads/${ravi.id}/status`, 200, { statusKey: 'lost', reason: 'Too dear' });
    await tick(DAY + 60_000);
    expect(await run(ravi.id, begun.id)).toMatchObject({ state: 'STOPPED', reason: 'The lead was closed' });
    expect(sentTo(ravi.email)).toEqual([]);
    expect(await start(ravi.id, 'gentle', 409)).toMatchObject({ code: 'LEAD_OVER' });
  });

  it('writes nothing to somebody who said stop, neither in a series nor in another automation', async () => {
    if (!E2E_DB_ENABLED) return;
    await publish([series('gentle', [email(), wait, email(), label('never')]), series('both', [{ kind: 'do', action: 'message', templateId: whatsapp }, email('SERVICE'), label('end')])]);
    const ravi = await lead();
    const begun = await start(ravi.id, 'gentle');
    expect(sentTo(ravi.email)).toHaveLength(1);
    const path = /<https:\/\/api\.shop\.test(\/api\/v1[^>]+)>/.exec(sentTo(ravi.email)[0]!.headers['List-Unsubscribe'])![1]!;
    expect((await request(app.getHttpServer()).post(path)).status).toBe(200);
    await tick(1_000);
    expect(await run(ravi.id, begun.id)).toMatchObject({ state: 'STOPPED', reason: 'They asked for no more messages' });
    await tick(DAY + 60_000);
    expect(sentTo(ravi.email)).toHaveLength(1);

    // Stopped before: a new series passes over the email, also one that is no offer. WhatsApp is another channel.
    await agree(ravi.email, 'SERVICE');
    await agree(`+91${ravi.phone}`, 'SERVICE');
    const later = await start(ravi.id, 'both');
    expect(later).toMatchObject({ state: 'DONE', steps: [{ what: 'message', state: 'DONE' }, { what: 'email', state: 'SKIPPED', note: 'Asked for no more messages' }, { what: 'label' }] });
    expect(messages).toContain(`91${ravi.phone}`);

    // A no to offers on WhatsApp keeps a series away from there, also with a message that is no offer.
    const meena = await lead();
    await agree(`+91${meena.phone}`, 'SERVICE');
    await agree(`+91${meena.phone}`, 'PROMOTION', false);
    expect((await start(meena.id, 'both')).steps[0]).toMatchObject({ what: 'message', state: 'SKIPPED', note: 'This person asked for no more messages' });
    expect(messages).not.toContain(`91${meena.phone}`);
  });

  it('sends an email from an automation too, only what was agreed to, and only as long as it is allowed', async () => {
    if (!E2E_DB_ENABLED) return;
    const greet = (purpose: 'PROMOTION' | 'SERVICE') => ({ ...series('greet', [wait, email(purpose)]), trigger: { type: 'lead_created' as const, to: '' } });
    await publish([greet('SERVICE')]);
    const [offersOnly, both] = [await lead(), await lead()];
    await agree(both.email, 'SERVICE');
    await tick();
    await tick(DAY + 60_000);
    expect(sentTo(offersOnly.email)).toEqual([]);
    expect((await as(priya, 'get', `/leads/${offersOnly.id}/automation-runs`))[0].steps.at(-1)).toMatchObject({ state: 'SKIPPED', note: 'No permission for service messages by email on record' });
    expect(sentTo(both.email)).toHaveLength(1);

    // An offer needs the switch that SoftDigit's owner has to allow.
    await expect(publish([greet('PROMOTION')], { ...ON, emailCampaigns: false })).rejects.toThrow('offers by email are not allowed');
    await expect(publish([greet('SERVICE')], { ...ON, automationEmails: false })).rejects.toThrow('switch on');
    await crm.publish({ features: ON, automations: [{ ...greet('SERVICE'), steps: [email('SERVICE')] }], emailOffers: { aDay: 1 } });
    const late = await lead();
    await agree(late.email, 'SERVICE');
    await tick();
    await tick(1_000);
    expect((await as(priya, 'get', `/leads/${late.id}/automation-runs`))[0].steps.at(-1)).toMatchObject({ state: 'SKIPPED', note: 'The emails of this day are used up' });
  });

  it('ends everywhere when series are switched off', async () => {
    if (!E2E_DB_ENABLED) return;
    const all = [series('gentle', [label('first'), wait, label('never')])];
    await publish(all);
    const ravi = await lead();
    const begun = await start(ravi.id, 'gentle');
    await publish(all, { ...ON, series: false });
    expect(await start(ravi.id, 'gentle', 403)).toMatchObject({ code: 'CRM_FEATURE_OFF' });
    await tick(DAY + 60_000);
    expect(await run(ravi.id, begun.id)).toMatchObject({ state: 'STOPPED', reason: 'Series are switched off' });
  });
});
