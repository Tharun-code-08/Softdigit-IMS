import { randomUUID } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import type { Queue } from 'bullmq';
import request = require('supertest');
import { MailService } from '../src/common/mail/mail.service';
import * as turnstile from '../src/common/security/turnstile';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { FOLLOW_UP_QUEUE } from '../src/modules/crm/activities/follow-up-reminders.jobs';
import { IntakeService } from '../src/modules/crm/forms/intake.service';
import { MeetingInvites } from '../src/modules/crm/meetings/meeting-invites.service';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { settleRelay } from './helpers/relay';

const features = { ...STARTER_SETUP.features, meetings: true, booking: true, forms: true };
const ALWAYS = { days: [0, 1, 2, 3, 4, 5, 6], from: '08:00', to: '20:00', holidays: [] };
const digits = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;

/** The public page where a customer picks a free time (#1176). Turnstile and mail are stand-ins. */
describe('CRM booking page (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let [priya, arun] = [] as unknown as Person[];
  let sent: jest.SpyInstance;
  const saved: Record<string, string | undefined> = {};
  jest.setTimeout(240_000);

  const db = <T>(work: () => Promise<T>) => TenantContext.run({ companyId: crm.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  const web = () => request(app.getHttpServer());
  const call = (as: string, method: 'get' | 'post' | 'put' | 'delete', path: string, status: number, body?: Json) => crm.call(as, method, `/crm${path}`, status, body);
  const rules = (hostIds: string[], more: Json = {}) => ({ shopId: crm.shopA, title: 'Visit our showroom', intro: 'Half an hour with us', hostIds, minutes: 30, gapMinutes: 0, noticeHours: 2, daysAhead: 7, place: '12 Main Road', active: true, ...more });
  const make = async (as: string, hostIds: string[], more: Json = {}) => {
    const { id } = await call(as, 'post', '/booking-pages', 201, rules(hostIds, more));
    return { id, url: (await call(as, 'get', '/booking-pages', 200)).pages.find((one: Json) => one.id === id).path as string };
  };
  const timesOf = (html: string) => [...html.matchAll(/name="at" value="([^"]+)"/g)].map((one) => one[1]!);
  const daysOf = (html: string) => [...html.matchAll(/href="\?day=([\d-]+)"/g)].map((one) => one[1]!);
  const day = (ahead: number) => new Date(Date.now() + 5.5 * 3_600_000 + ahead * 86_400_000).toISOString().slice(0, 10);
  const show = async (url: string, on = day(3)) => (await web().get(`${url}?day=${on}`).expect(200)).text;
  const book = (url: string, at: string, more: Json = {}) => web().post(url).type('form').send({ nonce: randomUUID(), v: '1', day: day(3), 'cf-turnstile-response': 'ok', at, name: 'Ravi Kumar', phone: digits(), ...more });
  const meetingsAt = (at: string) => db(() => crm.prisma.crmMeeting.findMany({ where: { companyId: crm.owner.companyId, startsAt: new Date(at) }, include: { people: true, lead: true } }));
  const work = async () => {
    for (let tries = 0; tries < 100; tries += 1) {
      await app.get(IntakeService, { strict: false }).sweep();
      if ((await db(() => crm.prisma.crmSubmission.count({ where: { companyId: crm.owner.companyId, state: 'NEW', attempts: 0 } }))) === 0) return;
      await new Promise((done) => setTimeout(done, 100));
    }
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    for (const [key, value] of Object.entries({ TURNSTILE_SITE_KEY: 'site-key', TURNSTILE_SECRET_KEY: 'secret-key' })) { saved[key] = process.env[key]; process.env[key] = value; }
    app = await createE2eApp();
    // The program's own round, every minute, would send an invitation at the moment this counts them.
    await app.get<Queue>(getQueueToken(FOLLOW_UP_QUEUE), { strict: false }).pause();
    jest.spyOn(turnstile, 'verifyTurnstile').mockResolvedValue(undefined);
    sent = jest.spyOn(app.get(MailService, { strict: false }), 'sendTenantMail').mockImplementation(async (_company, args) => ({ messageId: `<${randomUUID()}@out.test>`, providerMessageId: randomUUID(), to: args.to, from: 'shop@mail.test', accepted: [args.to], rejected: [] } as never));
    crm = await crmCompany(app);
    await crm.publish({ features, workingHours: ALWAYS });
    [priya, arun] = [await crm.person('Priya'), await crm.person('Arun')];
  });
  afterAll(async () => {
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    if (!app) return;
    await app.get<Queue>(getQueueToken(FOLLOW_UP_QUEUE), { strict: false }).resume();
    await app.close();
  });

  it('a salesperson gives away their own time only; a manager that of the shop', async () => {
    if (!E2E_DB_ENABLED) return;
    await call(priya.token, 'post', '/booking-pages', 403, rules([arun.id]));
    await call(priya.token, 'post', '/booking-pages', 403, rules([priya.id], { shopId: crm.shopB }));
    await call(priya.token, 'post', '/booking-pages', 400, rules([priya.id], { link: 'ftp://x' }));
    const own = await make(priya.token, [priya.id]);
    await call(arun.token, 'put', `/booking-pages/${own.id}`, 404, rules([arun.id]));
    expect((await call(arun.token, 'get', '/booking-pages', 200)).pages).toEqual([]);
    const shop = await make(crm.owner.token, [priya.id, arun.id]);
    expect((await call(priya.token, 'get', '/booking-pages', 200)).pages.map((one: Json) => one.id)).toEqual([own.id]);
    // The form behind it is not a lead form of the shop.
    expect(JSON.stringify(await call(crm.owner.token, 'get', '/forms', 200))).not.toContain('Visit our showroom');
    for (const one of [own, shop]) await call(crm.owner.token, 'delete', `/booking-pages/${one.id}`, 200);
    await web().get(own.url).expect(404);
  });

  it('shows free times and nothing else', async () => {
    if (!E2E_DB_ENABLED) return;
    const page = await make(priya.token, [priya.id], { gapMinutes: 15 });
    const first = await show(page.url);
    const times = timesOf(first);
    expect(times).toHaveLength(24);
    expect(first).toContain('With Priya,');
    expect(daysOf(first).length).toBeGreaterThan(5);
    const at = times[10]!;
    const lead = await crm.lead(priya.token, { name: 'Secret Buyer', shopId: crm.shopA });
    await crm.call(priya.token, 'post', '/crm/meetings', 201, { title: 'Secret talk', startsAt: at, minutes: 30, leadId: lead.id });
    const now = await show(page.url);
    // With a quarter of an hour kept free on both sides.
    expect(timesOf(now)).toEqual(times.filter((_, i) => i < 9 || i > 11));
    expect(now).not.toMatch(/Secret|taken|busy|e2e\.local/i);
    expect(now).not.toContain(priya.id);
    expect((await book(page.url, at)).text).toContain('just taken');
    // A time that was never offered: at night, far away, or made up.
    for (const wrong of [new Date(new Date(at).getTime() + 7 * 60_000).toISOString(), `${day(40)}T05:00:00.000Z`, 'tomorrow']) expect((await book(page.url, wrong)).text).toContain('just taken');
    await crm.publish({ workingHours: { ...ALWAYS, holidays: [day(3)] } });
    expect(daysOf(await show(page.url))).not.toContain(day(3));
    await crm.publish({ workingHours: ALWAYS });
  });

  it('makes the meeting and the lead, once, with the customer in it, and mails only whoever ticked', async () => {
    if (!E2E_DB_ENABLED) return;
    const page = await make(priya.token, [priya.id]);
    const [at, other] = [timesOf(await show(page.url))[0]!, timesOf(await show(page.url))[1]!];
    const [phone, nonce, email] = [digits(), randomUUID(), `b-${randomUUID().slice(0, 8)}@example.com`];
    const done = await book(page.url, at, { phone, nonce, email, tick0: 'yes', message: 'Twenty chairs' });
    expect(done.status).toBe(200);
    expect(done.text).toMatch(/Your meeting is booked[\s\S]*India time\)[\s\S]*With Priya[\s\S]*12 Main Road/);
    // Send pressed twice.
    expect((await book(page.url, at, { phone, nonce, email, tick0: 'yes', message: 'Twenty chairs' })).text).toContain('Your meeting is booked');
    await work();
    const [meeting, ...more] = await meetingsAt(at);
    expect(more).toEqual([]);
    expect(meeting).toMatchObject({ title: 'Visit our showroom', hostId: priya.id, state: 'PLANNED', note: 'Twenty chairs', lead: { ownerId: priya.id, sourceKey: 'website' }, people: [{ invite: expect.stringMatching(/WAITING|SENDING|SENT/) }] });
    await app.get(MeetingInvites, { strict: false }).sweep();
    expect(sent.mock.calls.filter(([, args]) => args.to === email)).toHaveLength(1);
    const mine = (await crm.call(priya.token, 'get', '/crm/meetings', 200)).find((one: Json) => one.id === meeting!.id);
    expect(mine).toMatchObject({ booked: true, about: { kind: 'lead', name: 'Ravi Kumar' }, people: [{ name: 'Ravi Kumar', phone: `+91${phone}` }] });
    const lead = await crm.call(priya.token, 'get', `/crm/leads/${meeting!.leadId}`, 200);
    expect(lead.timeline.map((one: Json) => one.type)).toEqual(expect.arrayContaining(['CREATED', 'MEETING']));
    await settleRelay(app, crm.owner.companyId);
    expect(await crm.prisma.notification.findMany({ where: { userId: priya.id, referenceId: meeting!.id } })).toMatchObject([{ title: 'A customer booked a meeting with you' }]);

    const quiet = `q-${randomUUID().slice(0, 8)}@example.com`;
    await book(page.url, other, { email: quiet });
    await work();
    await app.get(MeetingInvites, { strict: false }).sweep();
    expect(sent.mock.calls.filter(([, args]) => args.to === quiet)).toHaveLength(0);
    // A page customers booked on is switched off, not deleted.
    await call(priya.token, 'delete', `/booking-pages/${page.id}`, 400);
    await call(priya.token, 'put', `/booking-pages/${page.id}`, 200, rules([priya.id], { active: false }));
    await web().get(page.url).expect(404);
  });

  it('writes only to an address that is the customer\'s, and never shows the address of a colleague', async () => {
    if (!E2E_DB_ENABLED) return;
    const page = await make(priya.token, [priya.id]);
    const [phone, theirs, strange] = [digits(), `t-${randomUUID().slice(0, 8)}@example.com`, `s-${randomUUID().slice(0, 8)}@example.com`];
    await crm.lead(priya.token, { name: 'Known Buyer', phone, email: theirs });
    const at = timesOf(await show(page.url))[15]!;
    await book(page.url, at, { phone, email: strange, tick0: 'yes' });
    await work();
    await app.get(MeetingInvites, { strict: false }).sweep();
    expect((await meetingsAt(at))[0]).toMatchObject({ people: [{ invite: 'NONE' }] });
    expect(sent.mock.calls.filter(([, args]) => [theirs, strange].includes(args.to))).toEqual([]);

    // Somebody whose email stands in place of a name.
    await crm.prisma.user.update({ where: { id: priya.id }, data: { name: 'priya@e2e.local' } });
    const html = await show(page.url);
    expect(html).not.toMatch(/With |e2e\.local/);
    const done = (await book(page.url, timesOf(html)[3]!)).text;
    expect(done).toContain('is booked');
    expect(done).not.toMatch(/With |e2e\.local/);
    await crm.prisma.user.update({ where: { id: priya.id }, data: { name: 'Priya' } });
  });

  it('gives one time to one customer, however many press at the same moment', async () => {
    if (!E2E_DB_ENABLED) return;
    const page = await make(priya.token, [priya.id]);
    const at = timesOf(await show(page.url, day(4)))[5]!;
    const answers = await Promise.all(Array.from({ length: 6 }, () => book(page.url, at, { day: day(4) })));
    expect(answers.filter((one) => one.text.includes('Your meeting is booked'))).toHaveLength(1);
    expect(answers.filter((one) => one.text.includes('just taken'))).toHaveLength(5);
    expect(await meetingsAt(at)).toHaveLength(1);
    // Cancelled by the shop, the time is free again.
    const [one] = await meetingsAt(at);
    await crm.call(priya.token, 'post', `/crm/meetings/${one!.id}/finish`, 200, { state: 'CANCELLED' });
    expect(timesOf(await show(page.url, day(4)))).toContain(at);
  });

  it('a page of the shop gives a time as often as somebody is free', async () => {
    if (!E2E_DB_ENABLED) return;
    const page = await make(crm.owner.token, [priya.id, arun.id]);
    const html = await show(page.url, day(5));
    // Whose time it is, is not told.
    expect(html).not.toMatch(/Priya|Arun/);
    const at = timesOf(html)[7]!;
    const answers = await Promise.all(Array.from({ length: 4 }, () => book(page.url, at, { day: day(5) })));
    expect(answers.filter((one) => one.text.includes('Your meeting is booked'))).toHaveLength(2);
    expect((await meetingsAt(at)).map((one) => one.hostId).sort()).toEqual([priya.id, arun.id].sort());
    expect(timesOf(await show(page.url, day(5)))).not.toContain(at);
  });

  it('is protected like a lead form', async () => {
    if (!E2E_DB_ENABLED) return;
    const page = await make(arun.token, [arun.id], { title: '<script>x()</script>' });
    const answer = await web().get(page.url).expect(200);
    expect(answer.headers['content-security-policy']).toContain("default-src 'none'");
    expect(answer.text).toContain('&lt;script&gt;x()&lt;/script&gt;');
    const at = timesOf(await show(page.url, day(6)))[0]!;
    const many = digits();
    for (const [more, says] of [[{ name: '' }, 'write your name'], [{ phone: '12' }, 'check the phone'], [{ phone: '' }, 'phone number or an email'], [{ v: '9' }, 'changed just now'], [{ tick0: 'yes' }, 'take the tick']] as const) expect((await book(page.url, at, { day: day(6), ...more })).text).toContain(says);
    // A program that fills every field: thanked, and nothing is kept.
    await book(page.url, at, { website: 'x' });
    expect(await meetingsAt(at)).toHaveLength(0);
    const free = timesOf(await show(page.url, day(6)));
    for (const one of free.slice(1, 4)) expect((await book(page.url, one, { day: day(6), phone: many })).text).toContain('is booked');
    expect((await book(page.url, free[5]!, { day: day(6), phone: many })).text).toContain('several times today');

    await crm.publish({ features: { ...features, booking: false } });
    await web().get(page.url).expect(404);
    await crm.publish({ features });
    await crm.prisma.companyMembership.updateMany({ where: { userId: arun.id }, data: { status: 'REMOVED' } });
    await web().get(page.url).expect(404);
  });
});
