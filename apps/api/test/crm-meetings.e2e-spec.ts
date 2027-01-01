import { randomUUID } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import type { INestApplication } from '@nestjs/common';
import type { Queue } from 'bullmq';
import request = require('supertest');
import { MailService } from '../src/common/mail/mail.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { FOLLOW_UP_QUEUE, FollowUpReminders } from '../src/modules/crm/activities/follow-up-reminders.jobs';
import { MeetingInvites } from '../src/modules/crm/meetings/meeting-invites.service';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { WorkspaceMailService } from '../src/modules/email-senders/workspace-mail.service';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { settleRelay } from './helpers/relay';

const features = { ...STARTER_SETUP.features, meetings: true, deals: true };
const inHours = (hours: number) => new Date(Math.floor(Date.now() / 60_000) * 60_000 + hours * 3_600_000).toISOString();

/** Meetings, their invitations and the private calendar address (#1176). Nothing is really sent. */
describe('CRM meetings (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let [priya, arun, meera] = [] as unknown as Person[];
  let sent: jest.SpyInstance;
  jest.setTimeout(240_000);

  const db = <T>(work: () => Promise<T>) => TenantContext.run({ companyId: crm.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  const call = (as: string, method: 'get' | 'post' | 'patch' | 'delete', path: string, status: number, body?: Json) => crm.call(as, method, `/crm${path}`, status, body);
  const plan = (as: string, more: Json = {}, status = 201) => call(as, 'post', '/meetings', status, { title: 'Site visit', startsAt: inHours(30), minutes: 30, shopId: crm.shopA, ...more });
  const address = () => `buyer-${randomUUID().slice(0, 8)}@example.com`;
  const noticesOf = async (who: Person, like: string) => { await settleRelay(app, crm.owner.companyId); return crm.prisma.notification.findMany({ where: { userId: who.id, title: { contains: like } } }); };
  /** The calendar file of a mail, with its folded lines put together. */
  const fileOf = (nth: number) => { const { attachments } = sent.mock.calls[nth]![1] as Json; return { type: attachments[0].contentType as string, lines: (attachments[0].content as Buffer).toString('utf8').replace(/\r\n /g, '').split('\r\n') }; };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    // The program's own round, every minute, would send an invitation at the moment this counts them.
    await app.get<Queue>(getQueueToken(FOLLOW_UP_QUEUE), { strict: false }).pause();
    sent = jest.spyOn(app.get(MailService, { strict: false }), 'sendTenantMail').mockImplementation(async (_company, args) => ({ messageId: `<${randomUUID()}@out.test>`, providerMessageId: randomUUID(), to: args.to, from: 'shop@mail.test', accepted: [args.to], rejected: [] } as never));
    jest.spyOn(app.get(WorkspaceMailService, { strict: false }), 'receivingAddress').mockResolvedValue('acme@mail.test');
    crm = await crmCompany(app);
    await crm.publish({ features });
    [priya, arun, meera] = [await crm.person('Priya'), await crm.person('Arun'), await crm.person('Meera', crm.shopB)];
  });
  beforeEach(() => sent?.mockClear());
  afterAll(async () => {
    if (!app) return;
    await app.get<Queue>(getQueueToken(FOLLOW_UP_QUEUE), { strict: false }).resume();
    await app.close();
  });

  it('is off until it is switched on', async () => {
    if (!E2E_DB_ENABLED) return;
    await crm.publish({ features: { ...features, meetings: false } });
    expect(await call(priya.token, 'get', '/meetings', 403)).toMatchObject({ code: 'CRM_FEATURE_OFF' });
    expect((await call(priya.token, 'get', '/my-day', 200)).meetings).toBeNull();
    await crm.publish({ features });
  });

  it('is seen by who comes, who planned it and who sees the lead; a colleague is not told whose lead it is about', async () => {
    if (!E2E_DB_ENABLED) return;
    const lead = await crm.lead(priya.token, { name: 'Hidden Buyer' });
    const title = `Show the chairs ${randomUUID().slice(0, 6)}`;
    await plan(arun.token, { leadId: lead.id }, 404);
    await plan(priya.token, { leadId: lead.id, contactId: lead.contactId }, 400);
    await plan(priya.token, { hostId: meera.id }, 400);
    await plan(priya.token, { minutes: 0 }, 400);
    await plan(priya.token, { link: 'javascript:alert(1)' }, 400);
    const made = await plan(priya.token, { title, leadId: lead.id, shopId: undefined, colleagueIds: [arun.id], place: 'At the shop', note: 'Bring the samples' });
    expect(made).toMatchObject({ title, state: 'PLANNED', host: { id: priya.id }, about: { kind: 'lead', id: lead.id, name: 'Hidden Buyer' }, colleagues: [{ id: arun.id }], people: [], clash: false, booked: false });
    const seen = (as: string) => call(as, 'get', '/meetings', 200).then((rows: Json[]) => rows.find((one) => one.id === made.id));
    expect(await seen(arun.token)).toMatchObject({ title, about: null, place: 'At the shop' });
    expect(await seen(crm.owner.token)).toMatchObject({ about: { name: 'Hidden Buyer' } });
    expect(await seen(meera.token)).toBeUndefined();
    const third = await crm.person('Kavi');
    expect(await seen(third.token)).toBeUndefined();
    await call(third.token, 'patch', `/meetings/${made.id}`, 404, { title: 'x' });
    await call(meera.token, 'post', `/meetings/${made.id}/finish`, 404, { state: 'CANCELLED' });
    expect(await noticesOf(arun, 'Priya planned a meeting with you')).toHaveLength(1);
    expect((await call(priya.token, 'get', `/meetings?leadId=${lead.id}`, 200)).map((one: Json) => one.id)).toEqual([made.id]);
    expect(JSON.stringify((await call(arun.token, 'get', `/calendar?month=${new Date(new Date(made.startsAt).getTime() + 5.5 * 3_600_000).toISOString().slice(0, 7)}`, 200)).meetings)).toContain(title);

    // In the Bin with its lead, and back with it.
    await call(crm.owner.token, 'delete', `/leads/${lead.id}`, 200);
    expect(await seen(arun.token)).toBeUndefined();
    await call(crm.owner.token, 'post', `/leads/${lead.id}/restore`, 200);
    expect(await seen(arun.token)).toBeDefined();
  });

  it('says when the host has another meeting at that time', async () => {
    if (!E2E_DB_ENABLED) return;
    const startsAt = inHours(400);
    await plan(arun.token, { startsAt });
    expect(await plan(arun.token, { startsAt: new Date(new Date(startsAt).getTime() + 20 * 60_000).toISOString() })).toMatchObject({ clash: true });
    expect(await plan(arun.token, { startsAt: new Date(new Date(startsAt).getTime() + 50 * 60_000).toISOString() })).toMatchObject({ clash: false });
  });

  it('invites by email with a calendar file, tells of a change and a cancellation, each once', async () => {
    if (!E2E_DB_ENABLED) return;
    const email = address();
    const lead = await crm.lead(priya.token, { name: 'Ravi Kumar', email });
    const choices = await call(priya.token, 'get', `/meetings/people?leadId=${lead.id}`, 200);
    expect(choices).toEqual([{ id: lead.contactId, name: 'Ravi Kumar', email, main: true, refusal: null }]);
    const made = await plan(priya.token, { title: 'Look at the hall', leadId: lead.id, contactIds: [lead.contactId], invite: true, place: 'Hall 2', note: 'They are in a hurry' });
    expect(made.people).toEqual([expect.objectContaining({ id: lead.contactId, name: 'Ravi Kumar', invite: 'SENT', inviteNote: null })]);
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent.mock.calls[0]![1]).toMatchObject({ to: email, subject: 'Meeting: Look at the hall', replyTo: 'acme@mail.test' });
    expect((sent.mock.calls[0]![1] as Json).text).toMatch(/Priya from .*invites you to a meeting:\n\nLook at the hall\n.*India time\)\nWhere: Hall 2/s);
    expect((sent.mock.calls[0]![1] as Json).text).not.toContain('hurry');
    expect(fileOf(0).type).toContain('method=REQUEST');
    expect(fileOf(0).lines).toEqual(expect.arrayContaining(['METHOD:REQUEST', `UID:${made.id}@softdigit.crm`, 'SEQUENCE:0', 'SUMMARY:Look at the hall', 'LOCATION:Hall 2', `ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${email}`]));

    // A note is for the shop: nobody is written to about it.
    await call(priya.token, 'patch', `/meetings/${made.id}`, 200, { note: 'They called again' });
    expect(sent).toHaveBeenCalledTimes(1);
    const later = inHours(54);
    await call(priya.token, 'patch', `/meetings/${made.id}`, 200, { startsAt: later });
    expect(sent.mock.calls[1]![1]).toMatchObject({ subject: 'Changed: Look at the hall' });
    expect(fileOf(1).lines).toEqual(expect.arrayContaining(['SEQUENCE:1', `DTSTART:${later.replace(/[-:]|\.\d+/g, '')}`]));
    await app.get(MeetingInvites, { strict: false }).sweep();
    expect(sent).toHaveBeenCalledTimes(2);

    await call(priya.token, 'post', `/meetings/${made.id}/finish`, 200, { state: 'CANCELLED' });
    expect(sent.mock.calls[2]![1]).toMatchObject({ subject: 'Cancelled: Look at the hall' });
    expect(fileOf(2).lines).toEqual(expect.arrayContaining(['METHOD:CANCEL', 'SEQUENCE:2', 'STATUS:CANCELLED']));
    await call(priya.token, 'patch', `/meetings/${made.id}`, 400, { title: 'x' });
    await call(priya.token, 'post', `/meetings/${made.id}/finish`, 400, { state: 'PLANNED' });
    const history = (await call(priya.token, 'get', `/leads/${lead.id}`, 200)).timeline.filter((one: Json) => one.type === 'MEETING').map((one: Json) => one.data.what);
    expect(history.sort()).toEqual(['CANCELLED', 'MOVED', 'PLANNED']);
    expect(sent).toHaveBeenCalledTimes(3);
  });

  it('writes to nobody who said stop or never agreed, and a person who is taken out hears that it is off', async () => {
    if (!E2E_DB_ENABLED) return;
    const email = address();
    const lead = await crm.lead(priya.token, { name: 'Stopped', email });
    await call(priya.token, 'post', `/leads/${lead.id}/permissions`, 200, { given: false, agreed: [{ channel: 'EMAIL', purpose: 'SERVICE' }] });
    expect((await plan(priya.token, { leadId: lead.id, contactIds: [lead.contactId], invite: true })).people).toEqual([expect.objectContaining({ invite: 'NOT_ALLOWED', inviteNote: 'Asked for no more messages' })]);
    // Their enquiry is old, and they agreed to nothing else.
    const old = await crm.lead(priya.token, { name: 'Long ago', email: address() });
    await db(() => crm.prisma.crmLead.update({ where: { id: old.id }, data: { enquiryAt: new Date(Date.now() - 30 * 86_400_000) } }));
    await db(() => crm.prisma.crmContactPermission.deleteMany({ where: { companyId: crm.owner.companyId, contactPoint: { value: old.email } } })).catch(() => undefined);
    const refused = (await plan(priya.token, { leadId: old.id, contactIds: [old.contactId], invite: true })).people[0];
    expect(refused.invite).toBe('NOT_ALLOWED');
    expect(sent).not.toHaveBeenCalled();

    const two = await crm.lead(priya.token, { name: 'Taken out', email: address() });
    const made = await plan(priya.token, { leadId: two.id, contactIds: [two.contactId], invite: true });
    expect((await call(priya.token, 'patch', `/meetings/${made.id}`, 200, { contactIds: [] })).people).toEqual([]);
    expect(fileOf(1).lines).toContain('METHOD:CANCEL');
    expect(await db(() => crm.prisma.crmMeetingPerson.count({ where: { meetingId: made.id } }))).toBe(0);
  });

  it('tells of a cancellation that came while the invitation was on its way', async () => {
    if (!E2E_DB_ENABLED) return;
    const lead = await crm.lead(priya.token, { name: 'Quick change', email: address() });
    const made = await plan(priya.token, { title: 'Short notice', leadId: lead.id, contactIds: [lead.contactId] });
    let arrive = () => undefined as void;
    sent.mockImplementationOnce(async (_company, args) => { await new Promise<void>((done) => { arrive = done; }); return { messageId: `<${randomUUID()}@out.test>`, to: args.to, from: 'shop@mail.test' } as never; });
    const first = call(priya.token, 'patch', `/meetings/${made.id}`, 200, { invite: true });
    for (let tries = 0; tries < 100 && sent.mock.calls.length === 0; tries += 1) await new Promise((done) => setTimeout(done, 50));
    await call(priya.token, 'post', `/meetings/${made.id}/finish`, 200, { state: 'CANCELLED' });
    arrive();
    await first;
    await app.get(MeetingInvites, { strict: false }).sweep();
    expect(sent.mock.calls.map(([, args]) => (args as Json).subject)).toEqual(['Meeting: Short notice', 'Cancelled: Short notice']);
  });

  it('a colleague takes out neither whom they may not see, nor anybody by taking themselves out', async () => {
    if (!E2E_DB_ENABLED) return;
    const lead = await crm.lead(priya.token, { name: 'Unseen Guest', email: address() });
    const made = await plan(priya.token, { leadId: lead.id, contactIds: [lead.contactId], invite: true, colleagueIds: [arun.id] });
    sent.mockClear();
    expect((await call(arun.token, 'patch', `/meetings/${made.id}`, 200, { contactIds: [] })).people).toEqual([expect.objectContaining({ id: null, name: 'Unseen Guest', phone: null })]);
    expect(await call(arun.token, 'patch', `/meetings/${made.id}`, 200, { colleagueIds: [] })).toEqual({ id: made.id, givenAway: true });
    expect(sent).not.toHaveBeenCalled();
  });

  it('a meeting that took place is a talk with the person, and is asked about in My day until somebody says so', async () => {
    if (!E2E_DB_ENABLED) return;
    const lead = await crm.lead(priya.token);
    const made = await plan(priya.token, { title: 'Yesterday', leadId: lead.id, startsAt: inHours(-30) });
    const day = (await call(priya.token, 'get', '/my-day', 200)).meetings;
    expect(day.open.map((one: Json) => one.id)).toContain(made.id);
    expect(await call(priya.token, 'post', `/meetings/${made.id}/finish`, 200, { state: 'HELD', outcome: 'Wants 20 chairs' })).toMatchObject({ state: 'HELD', outcome: 'Wants 20 chairs' });
    const now = await call(priya.token, 'get', `/leads/${lead.id}`, 200);
    expect(['contacted', 'qualified']).toContain(now.statusKey);
    expect(now.timeline.find((one: Json) => one.type === 'STATUS' && one.toStatusKey === 'contacted')).toMatchObject({ rule: 'A meeting took place' });
    expect((await call(priya.token, 'get', '/my-day', 200)).meetings.open.map((one: Json) => one.id)).not.toContain(made.id);
  });

  it('reminds everybody of the shop who comes, half an hour before, once', async () => {
    if (!E2E_DB_ENABLED) return;
    const title = `Soon ${randomUUID().slice(0, 6)}`;
    const made = await plan(priya.token, { title, startsAt: inHours(0.4), colleagueIds: [arun.id] });
    const far = `Far ${randomUUID().slice(0, 6)}`;
    await plan(priya.token, { title: far, startsAt: inHours(3) });
    const reminders = app.get(FollowUpReminders);
    await reminders.run();
    await reminders.run();
    for (const one of [priya, arun]) expect(await noticesOf(one, `Meeting soon: ${title}`)).toHaveLength(1);
    expect(await noticesOf(priya, `Meeting soon: ${far}`)).toHaveLength(0);
    await call(priya.token, 'post', `/meetings/${made.id}/finish`, 200, { state: 'CANCELLED' });
    expect(await noticesOf(arun, 'Priya cancelled a meeting')).toHaveLength(1);
  });

  it('two people who become one keep their meetings', async () => {
    if (!E2E_DB_ENABLED) return;
    const [keep, other] = [await crm.lead(priya.token, { name: 'Keep' }), await crm.lead(priya.token, { name: 'Other' })];
    const made = await plan(priya.token, { contactId: other.contactId, shopId: undefined, contactIds: [other.contactId, keep.contactId] });
    await call(crm.owner.token, 'post', '/people/merge', 200, { keepId: keep.contactId, otherId: other.contactId });
    expect((await call(priya.token, 'get', `/meetings?contactId=${keep.contactId}`, 200)).find((one: Json) => one.id === made.id)).toMatchObject({ about: { kind: 'person', id: keep.contactId }, people: [{ name: 'Keep' }] });
  });

  it('gives each person a private calendar address that ends with a new one, and when they leave', async () => {
    if (!E2E_DB_ENABLED) return;
    const read = (path: string) => request(app.getHttpServer()).get(path);
    const lena = await crm.person('Lena');
    const mine = `Mine ${randomUUID().slice(0, 6)}`;
    const notMine = `Not mine ${randomUUID().slice(0, 6)}`;
    const lead = await crm.lead(lena.token, { name: 'Secret Buyer' });
    await plan(lena.token, { title: mine, leadId: lead.id, shopId: undefined, note: 'Secret note' });
    await plan(priya.token, { title: notMine });
    expect(await call(lena.token, 'get', '/calendar-feed', 200)).toEqual({ since: null });
    const { path } = await call(lena.token, 'post', '/calendar-feed', 201);
    const file = await read(path).expect(200);
    expect(file.headers['content-type']).toContain('text/calendar');
    expect(file.text).toContain(`SUMMARY:${mine}`);
    expect(file.text).not.toMatch(/Secret|Not mine/);
    const again = (await call(lena.token, 'post', '/calendar-feed', 201)).path;
    await read(path).expect(404);
    await read(again).expect(200);
    await crm.publish({ features: { ...features, meetings: false } });
    await read(again).expect(404);
    await crm.publish({ features });
    await read(again).expect(200);
    await crm.prisma.companyMembership.updateMany({ where: { userId: lena.id }, data: { status: 'REMOVED' } });
    await read(again).expect(404);
    await read('/api/v1/public/crm/calendar/nobody').expect(404);
  });
});
