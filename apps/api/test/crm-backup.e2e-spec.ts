import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { TenantBackupService } from '../src/modules/backup/tenant-backup.service';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

/** The CRM of a company goes into its backup file and comes back whole into an empty company (#1091). */
describe('the CRM in a workspace backup (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let priya: Person;
  let backups: TenantBackupService;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    crm = await crmCompany(app);
    priya = await crm.person('Priya');
    backups = app.get(TenantBackupService, { strict: false });
  });
  afterAll(async () => { if (app) await app.close(); });

  const as = <T>(companyId: string, work: () => Promise<T>) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  const makeEmpty = async () => {
    const tag = randomUUID().slice(0, 8);
    return (await TenantContext.runWithSystemAccess(async () => await crm.prisma.company.create({ data: { companyCode: `RST-${tag}`, companyName: `Restored ${tag}`, isActive: false, subscriptionPlan: 'PLUS', subscriptionStatus: 'ACTIVE', billingCycle: 'YEARLY' } }))).id;
  };
  /** Through the encrypted file, as in a real restore. */
  const throughFile = async (companyId = crm.owner.companyId) => backups.parseBackupBuffer(backups.serializeBackup(await as(companyId, () => backups.exportCompany(companyId))));

  /** Shop numbers are unique in a database, and here the copy stands beside its source. */
  const renumbered = (payload: Awaited<ReturnType<typeof throughFile>>) => ({ ...payload, shops: payload.shops.map((shop, i) => ({ ...shop, shopNumber: `RST-${i}-${randomUUID().slice(0, 8)}` })) });

  it('brings back leads with their people, history, permissions and setup', async () => {
    if (!E2E_DB_ENABLED) return;
    await crm.publish({ sources: [...STARTER_SETUP.sources, { key: 'fair', name: 'Fair', active: true }], assignment: [{ shopIds: [crm.shopA], cities: [], productGroups: [], userIds: [priya.id] }, { shopIds: [], cities: [], productGroups: [], userIds: [crm.owner.user.id] }] });
    const [phone, second] = ['9845011122', '9845011133'];
    const first = await crm.lead(priya.token, { name: 'Ravi', phone, email: 'ravi@example.com', organisation: 'Ravi Stores', city: 'Salem', need: '20 chairs', budget: '45000', followUpAt: '2027-05-04T10:00:00Z' });
    await crm.call(priya.token, 'post', `/crm/leads/${first.id}/calls`, 200, { outcome: 'INTERESTED', note: 'Wants teak' });
    const agreed = [{ channel: 'WHATSAPP', purpose: 'PROMOTION' }];
    await crm.call(priya.token, 'post', `/crm/leads/${first.id}/permissions`, 200, { given: true, agreed });
    await crm.call(priya.token, 'post', `/crm/leads/${first.id}/permissions`, 200, { given: false, agreed });
    await crm.call(priya.token, 'post', `/crm/leads/${first.id}/convert`, 200, {});
    const again = await crm.lead(priya.token, { name: 'Ravi', phone, need: '5 tables', sourceKey: 'fair' });
    // The same person under a second number, merged by the owner.
    const twin = await crm.lead(priya.token, { name: 'Ravi K', phone: second, need: 'A bed' });
    await crm.call(crm.owner.token, 'post', '/crm/people/merge', 200, { keepId: again.contactId, otherId: twin.contactId });

    // What the AI thought of one of them, and the call that is still to be made.
    await as(crm.owner.companyId, async () => {
      await crm.prisma.crmLead.update({ where: { id: first.id }, data: { temperature: 'WARM', points: 40, marks: ['MISTAKE'], verify: 'NO_ANSWER' } });
      await crm.prisma.crmLeadScore.create({ data: { companyId: crm.owner.companyId, leadId: first.id, temperature: 'WARM', points: 40, reason: 'Asked for chairs', signals: { saidNeed: true }, facts: { need: 'chairs', budget: null, when: null }, marks: ['MISTAKE'], model: 'm', promptVersion: 'judge-1' } });
      // A sale being worked on, with its product and its history.
      const lead = await crm.prisma.crmLead.findUniqueOrThrow({ where: { id: first.id } });
      const stage = { pipelineKey: 'sales', stageKey: 'quoted', stageKind: 'OPEN' as const, shopId: crm.shopA };
      await crm.prisma.crmDeal.create({ data: { ...stage, companyId: crm.owner.companyId, contactId: lead.contactId, leadId: lead.id, ownerId: priya.id, title: 'Twenty chairs', value: 30000, items: { create: { companyId: crm.owner.companyId, productId: crm.owner.productId, name: 'Chair', quantity: 20, price: 1500 } }, events: { create: { ...stage, companyId: crm.owner.companyId, type: 'CREATED', stageName: 'Quoted', chance: 40, ownerId: priya.id } } } });
    });

    // One of them waits in the Bin, and does not come back to life with the file.
    await crm.call(crm.owner.token, 'delete', `/crm/leads/${twin.id}`, 200);

    // Somebody added without a lead, and a company that is a part of another.
    const group = await crm.call(crm.owner.token, 'post', '/crm/organisations', 201, { name: 'Ravi Group', shopId: crm.shopA });
    await crm.call(crm.owner.token, 'post', '/crm/organisations', 201, { name: 'Ravi Branch', shopId: crm.shopA, parentId: group.id });
    await crm.call(crm.owner.token, 'post', '/crm/people', 201, { name: 'By Hand', shopId: crm.shopA });

    // A meeting with a place on a booking page behind it, and a visit with where somebody was.
    await as(crm.owner.companyId, async () => {
      const companyId = crm.owner.companyId;
      const form = await crm.prisma.crmForm.create({ data: { companyId, shopId: crm.shopA, name: 'Visit us', publicKey: randomUUID(), waCode: 'B0B0B0', sourceKey: 'website' } });
      const page = await crm.prisma.crmBookingPage.create({ data: { companyId, shopId: crm.shopA, formId: form.id, publicKey: 'old-address', title: 'Visit us', hostIds: [priya.id, crm.owner.user.id], minutes: 30, gapMinutes: 0, noticeHours: 2, daysAhead: 7, active: true } });
      await crm.prisma.crmMeeting.create({ data: { companyId, shopId: crm.shopA, title: 'Look at chairs', startsAt: new Date('2027-05-04T10:00:00Z'), endsAt: new Date('2027-05-04T10:30:00Z'), hostId: crm.owner.user.id, leadId: first.id, bookingPageId: page.id, people: { create: [{ companyId, contactId: first.contactId, invite: 'SENT', invitedAt: new Date() }, { companyId, userId: priya.id }] } } });
      await crm.prisma.crmVisit.create({ data: { companyId, shopId: crm.shopA, userId: crm.owner.user.id, onDay: new Date('2027-01-04'), contactId: first.contactId, checkedInAt: new Date(), places: { create: { companyId, at: 'IN', latitude: 13, longitude: 80, accuracy: 10, takenAt: new Date() } } } });
      await crm.prisma.crmCalendarFeed.create({ data: { companyId, userId: crm.owner.user.id, tokenHash: randomUUID() } });
      await crm.prisma.crmContact.update({ where: { id: first.contactId }, data: { birthDay: 5, birthMonth: 12 } });
    });

    const payload = await throughFile();
    expect(JSON.stringify(payload)).not.toMatch(/old-address|latitude|tokenHash/);
    expect(payload.crmOrganisations).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'Ravi Branch', parentId: group.id, ownerId: crm.owner.user.id })]));
    expect(payload.crmContacts).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'By Hand', ownerId: crm.owner.user.id, createdById: crm.owner.user.id })]));
    expect(payload.crmLeads).toHaveLength(3);
    const target = await makeEmpty();
    await as(target, () => backups.applyTenantReplace(target, renumbered(payload), crm.owner.user.id));

    const read = <T>(work: () => Promise<T>) => as(target, work);
    const leads = await read(() => crm.prisma.crmLead.findMany({ where: { companyId: target }, include: { contact: { include: { organisation: true, customer: true } }, events: { orderBy: { createdAt: 'asc' } }, activities: true, previousLead: true, shop: true }, orderBy: { createdAt: 'asc' } }));
    expect(leads.map((one) => one.need)).toEqual(['20 chairs', '5 tables', 'A bed']);
    expect(await read(() => crm.prisma.crmOrganisation.findFirstOrThrow({ where: { companyId: target, name: 'Ravi Branch' }, include: { parent: true } }))).toMatchObject({ parent: { name: 'Ravi Group', companyId: target } });
    const [chairs, tables, bed] = leads;
    expect([chairs.deletedAt, tables.deletedAt, bed.deletedAt]).toEqual([null, null, expect.any(Date)]);
    expect(chairs).toMatchObject({ statusKey: 'converted', ownerId: null, contact: { name: 'Ravi', phone, organisation: { name: 'Ravi Stores' }, customer: { customerName: expect.any(String) } }, shop: { companyId: target } });
    expect(chairs.budget?.toString()).toBe('45000');
    expect(chairs.id).not.toBe(first.id);
    expect(chairs).toMatchObject({ temperature: 'WARM', points: 40, marks: ['MISTAKE'], verify: 'NO_ANSWER', aiDueAt: null });
    expect(await read(() => crm.prisma.crmLeadScore.findMany({ where: { companyId: target } }))).toMatchObject([{ leadId: chairs.id, reason: 'Asked for chairs', signals: { saidNeed: true }, facts: { need: 'chairs' } }]);
    const deals = await read(() => crm.prisma.crmDeal.findMany({ where: { companyId: target }, include: { items: { include: { product: true } }, events: true, shop: true } }));
    expect(deals).toMatchObject([{ leadId: chairs.id, contactId: chairs.contactId, title: 'Twenty chairs', stageKey: 'quoted', shop: { companyId: target }, events: [{ type: 'CREATED', stageName: 'Quoted', chance: 40, shopId: deals[0]!.shopId }] }]);
    expect(deals[0]!.items).toMatchObject([{ name: 'Chair', product: { companyId: target } }]);
    expect(chairs.activities.map((one) => one.type).sort()).toEqual(['CALL', 'FOLLOW_UP']);
    expect(chairs.activities.find((one) => one.type === 'FOLLOW_UP')!.dueAt?.toISOString()).toBe('2027-05-04T10:00:00.000Z');
    expect(chairs.events.find((one) => one.type === 'CONVERTED')!.data).toMatchObject({ customerId: chairs.contact.customer!.id });
    expect(tables).toMatchObject({ sourceKey: 'fair', previousLeadId: chairs.id });
    expect(bed.personId).toBe(tables.personId);
    const people = await read(() => crm.prisma.crmPerson.findMany({ where: { companyId: target } }));
    expect(people.filter((one) => one.mergedIntoId === tables.personId)).toHaveLength(1);
    const points = await read(() => crm.prisma.crmContactPoint.findMany({ where: { companyId: target, kind: 'PHONE' }, include: { permissions: { where: { channel: 'WHATSAPP', purpose: 'PROMOTION' }, orderBy: { createdAt: 'desc' } } } }));
    expect(new Set(points.map((one) => one.personId))).toEqual(new Set([tables.personId]));
    // The stop came last, and it still does.
    const before = await crm.prisma.crmContactPermission.findMany({ where: { companyId: crm.owner.companyId, channel: 'WHATSAPP', purpose: 'PROMOTION' }, orderBy: { createdAt: 'desc' } });
    const said = (rows: { given: boolean; createdAt: Date }[]) => rows.map((one) => [one.given, one.createdAt.toISOString()]);
    expect(said(before).map(([given]) => given)).toEqual([false, true]);
    expect(said(points.find((one) => one.value.endsWith(phone))!.permissions)).toEqual(said(before));
    // Priya is not a member here. Her rule goes, and does not turn into one for everybody.
    const setup = await read(() => crm.prisma.crmSetupVersion.findFirstOrThrow({ where: { companyId: target, state: 'PUBLISHED' } }));
    expect(setup.document).toMatchObject({ assignment: [], sources: expect.arrayContaining([{ key: 'fair', name: 'Fair', active: true }]) });

    // Nothing can be booked or is sent from the copy, and where somebody was is not in the file.
    const meetings = await read(() => crm.prisma.crmMeeting.findMany({ where: { companyId: target }, include: { people: true, bookingPage: true } }));
    expect(meetings).toMatchObject([{ title: 'Look at chairs', leadId: chairs.id, hostId: null, bookingPage: { active: false, hostIds: [] }, people: [{ contactId: chairs.contactId, invite: 'SENT', invitedAt: null }] }]);
    expect(meetings[0]!.bookingPage!.publicKey).not.toBe('old-address');
    expect(chairs.contact).toMatchObject({ birthDay: 5, birthMonth: 12, birthYear: null });

    // The company it came from is as it was.
    expect((await crm.call(priya.token, 'get', `/crm/leads/${first.id}`, 200)).owner.name).toBe('Priya');
  });

  it('brings back whose meetings and visits they were, for people who work in the copy', async () => {
    if (!E2E_DB_ENABLED) return;
    const payload = await throughFile();
    const target = await makeEmpty();
    const { roleId } = await crm.prisma.companyMembership.findFirstOrThrow({ where: { companyId: crm.owner.companyId, userId: crm.owner.user.id } });
    await as(target, () => crm.prisma.companyMembership.create({ data: { companyId: target, userId: crm.owner.user.id, roleId, status: 'ACTIVE' } }));
    await as(target, () => backups.applyTenantReplace(target, renumbered(payload), crm.owner.user.id));
    expect(await as(target, () => crm.prisma.crmMeeting.findFirstOrThrow({ where: { companyId: target }, include: { bookingPage: true } }))).toMatchObject({ hostId: crm.owner.user.id, bookingPage: { hostIds: [crm.owner.user.id], active: false } });
    expect(await as(target, () => crm.prisma.crmVisit.findMany({ where: { companyId: target }, include: { places: true } }))).toMatchObject([{ userId: crm.owner.user.id, checkedInAt: expect.any(Date), places: [] }]);
  });

  it('more than 5,000 leads do not stop the backup of the shop', async () => {
    if (!E2E_DB_ENABLED) return;
    const big = await crmCompany(app);
    const one = await big.lead(big.owner.token);
    const { id: _id, answers: _answers, ...row } = await big.prisma.crmLead.findUniqueOrThrow({ where: { id: one.id } });
    for (let i = 0; i < 6; i += 1) await big.prisma.crmLead.createMany({ data: Array.from({ length: 1_000 }, () => ({ ...row })) });
    const payload = await throughFile(big.owner.companyId);
    expect(payload.crmLeads).toHaveLength(6_001);
    expect(new Set(payload.crmLeads!.map((lead: Json) => lead.id)).size).toBe(6_001);
  });

  it('a file from before the CRM is still read and restored', async () => {
    if (!E2E_DB_ENABLED) return;
    const payload = await throughFile();
    const old = Object.fromEntries(Object.entries(payload).filter(([key]) => !key.startsWith('crm'))) as typeof payload;
    const read = backups.parseBackupBuffer(backups.serializeBackup(old));
    expect(read.crmLeads).toBeUndefined();
    const target = await makeEmpty();
    await as(target, () => backups.applyTenantReplace(target, renumbered(read), crm.owner.user.id));
    expect(await as(target, () => crm.prisma.customer.count({ where: { shop: { companyId: target } } }))).toBe(payload.customers.length);
    // And one whose CRM part is broken is refused.
    expect(() => backups.parseBackupBuffer(backups.serializeBackup({ ...payload, crmLeads: 'x' as never }))).toThrow('invalid entity collection');
  });

  it('an imported list can still be taken back after a restore, with what it brought', async () => {
    if (!E2E_DB_ENABLED) return;
    const from = await crmCompany(app);
    const file = Buffer.from('Name,Phone,Need\nAsha,9810000001,Shelf');
    const fields = { columns: ['name', 'phone', 'need'], shopId: from.shopA, sourceKey: 'exhibition', owner: 'none', agreed: 'enquiry', proof: 'Stand', known: 'add', key: randomUUID() };
    let req = from.send(from.owner.token, 'post', '/crm/imports').attach('file', file, 'list.csv');
    for (const [key, value] of Object.entries(fields)) req = req.field(key, typeof value === 'string' ? value : JSON.stringify(value));
    expect((await req).body.data).toMatchObject({ added: 1 });
    const payload = await throughFile(from.owner.companyId);
    const target = await makeEmpty();
    await as(target, () => backups.applyTenantReplace(target, renumbered(payload), from.owner.user.id));
    const batch = await as(target, () => crm.prisma.crmImport.findFirstOrThrow({ where: { companyId: target } }));
    const sources = await as(target, () => crm.prisma.crmContactPermission.findMany({ where: { companyId: target }, select: { source: true }, distinct: ['source'] }));
    expect(sources).toEqual([{ source: `Import ${batch.id}` }]);
  });

  it('is not put over a company that has leads', async () => {
    if (!E2E_DB_ENABLED) return;
    const target = await makeEmpty();
    await as(target, () => crm.prisma.crmPerson.create({ data: { companyId: target } }));
    const payload = await throughFile();
    await expect(as(target, () => backups.applyTenantReplace(target, renumbered(payload), crm.owner.user.id))).rejects.toThrow('empty recovery target');
    const set = await makeEmpty();
    await as(set, () => crm.prisma.crmSetupVersion.create({ data: { companyId: set, version: 1, state: 'PUBLISHED', document: {} } }));
    await expect(as(set, () => backups.applyTenantReplace(set, payload, crm.owner.user.id))).rejects.toThrow('empty recovery target');
  });
});
