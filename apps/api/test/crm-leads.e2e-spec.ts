import type { INestApplication } from '@nestjs/common';
import { FollowUpReminders } from '../src/modules/crm/activities/follow-up-reminders.jobs';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { settleRelay } from './helpers/relay';

/** A lead from the first call to the customer and the quotation (#1091). */
describe('leads (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let priya: Person;
  let arun: Person;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    crm = await crmCompany(app);
    [priya, arun] = [await crm.person('Priya'), await crm.person('Arun')];
  });
  afterAll(async () => { if (app) await app.close(); });
  const post = (token: string, lead: Json, what: string, body?: Json, status = 200) => crm.call(token, 'post', `/crm/leads/${lead.id}/${what}`, status, body);

  it('a salesperson adds, calls, is reminded, converts and sends a quotation without typing anything twice', async () => {
    if (!E2E_DB_ENABLED) return;
    let lead = await crm.lead(priya.token, { name: 'Ravi Kumar', phone: '90000 12345', email: 'Ravi@Example.com', city: 'Chennai', agreed: [{ channel: 'PHONE', purpose: 'ENQUIRY' }] });
    expect(lead).toMatchObject({ statusKey: 'assigned', owner: { name: 'Priya' }, need: '20 chairs' });

    lead = await post(priya.token, lead, 'calls', { outcome: 'NO_ANSWER', followUpAt: new Date(Date.now() - 60_000).toISOString() });
    expect(lead).toMatchObject({ statusKey: 'attempting' });
    // The reminder goes out once.
    const reminders = app.get(FollowUpReminders);
    await reminders.run();
    await reminders.run();
    await settleRelay(app, crm.owner.companyId);
    expect(await crm.prisma.notification.count({ where: { userId: priya.id, title: 'Follow up: Ravi Kumar' } })).toBe(1);
    expect((await crm.call(priya.token, 'get', '/crm/my-day', 200)).today.map((one: Json) => one.name)).toEqual(['Ravi Kumar']);

    lead = await post(priya.token, lead, 'calls', { outcome: 'WANTS_PRICE', note: 'About 75,000' });
    expect(lead).toMatchObject({ statusKey: 'contacted', nextFollowUpAt: null });
    lead = await crm.call(priya.token, 'patch', `/crm/leads/${lead.id}`, 200, { budget: 75000, neededBy: '2027-01-15' });
    expect(lead).toMatchObject({ statusKey: 'qualified', budget: '75000', neededBy: '2027-01-15' });

    // The Sales role has no right to change shop data, and needs none here.
    await crm.call(priya.token, 'post', '/customers', 403, { customerName: 'X', shopId: crm.shopA });
    lead = await post(priya.token, lead, 'convert', {});
    expect(lead).toMatchObject({ statusKey: 'converted', customerId: expect.any(String) });
    expect(await crm.prisma.customer.findUniqueOrThrow({ where: { id: lead.customerId } })).toMatchObject({ customerName: 'Ravi Kumar', phone: '90000 12345', email: 'ravi@example.com', city: 'Chennai', shopId: crm.shopA });

    const quotation = await post(priya.token, lead, 'quotations', { items: [{ productId: crm.owner.productId, quantity: 20, unitPrice: 3500 }] }, 201);
    expect(quotation).toMatchObject({ status: 'DRAFT', totalValue: '70000' });
    expect(await post(priya.token, lead, `quotations/${quotation.id}/send`)).toMatchObject({ status: 'SENT' });
    expect((await crm.call(priya.token, 'get', `/crm/leads/${lead.id}/quotations`, 200))).toMatchObject([{ id: quotation.id, status: 'SENT' }]);
    lead = await crm.call(priya.token, 'get', `/crm/leads/${lead.id}`, 200);
    expect(lead.timeline.filter((one: Json) => one.type === 'STATUS').map((one: Json) => one.toStatusKey).reverse()).toEqual(['assigned', 'attempting', 'contacted', 'qualified', 'converted']);
  });

  it('keeps the GSTIN of a company, says when it looks wrong, and lets it be corrected', async () => {
    if (!E2E_DB_ENABLED) return;
    const company = `GK Traders ${Math.random()}`;
    await crm.call(priya.token, 'post', '/crm/leads', 400, { name: 'No company', phone: '9000012399', sourceKey: 'walk_in', gstin: '33ABCDE1234F1Z5' });
    let lead = await crm.lead(priya.token, { organisation: company, gstin: ' 33abcde1234f1z5 ' });
    expect(lead).toMatchObject({ organisation: company, gstin: '33ABCDE1234F1Z5', gstinWrong: true });
    lead = await crm.call(priya.token, 'patch', `/crm/leads/${lead.id}`, 200, { gstin: '27AAPFU0939F1ZV' });
    expect(lead).toMatchObject({ gstin: '27AAPFU0939F1ZV', gstinWrong: false });
    lead = await crm.call(priya.token, 'patch', `/crm/leads/${lead.id}`, 200, { gstin: null });
    expect(lead).toMatchObject({ gstin: null, gstinWrong: false });
  });

  it('answers alone never make a lead contacted or qualified', async () => {
    if (!E2E_DB_ENABLED) return;
    const lead = await crm.lead(priya.token, { budget: 5000, neededBy: '2027-02-01' });
    expect(lead.statusKey).toBe('assigned');
    expect((await crm.call(priya.token, 'patch', `/crm/leads/${lead.id}`, 200, { need: '30 chairs' })).statusKey).toBe('assigned');
    expect((await post(priya.token, lead, 'notes', { note: 'looks very interested' })).statusKey).toBe('assigned');
    expect((await post(priya.token, lead, 'calls', { outcome: 'WRONG_NUMBER' })).statusKey).toBe('attempting');
    expect((await post(priya.token, lead, 'calls', { outcome: 'INTERESTED' })).statusKey).toBe('qualified');
  });

  it('moves forward by facts only, is closed by a person with a reason, and can be taken back', async () => {
    if (!E2E_DB_ENABLED) return;
    let lead = await crm.lead(priya.token);
    lead = await post(priya.token, lead, 'calls', { outcome: 'INTERESTED' });
    expect(lead).toMatchObject({ statusKey: 'contacted', undo: { statusKey: 'assigned' } });
    lead = await post(priya.token, lead, 'undo');
    expect(lead).toMatchObject({ statusKey: 'assigned', undo: null });
    await post(priya.token, lead, 'undo', undefined, 409);
    lead = await post(priya.token, lead, 'calls', { outcome: 'INTERESTED' });
    // A new owner changes the owner, not the status.
    const given = await crm.call(crm.owner.token, 'post', `/crm/leads/${lead.id}/owner`, 200, { ownerId: arun.id });
    expect(given).toMatchObject({ statusKey: 'contacted', owner: { name: 'Arun' } });
    await post(arun.token, lead, 'status', { statusKey: 'lost' }, 400);
    await post(arun.token, lead, 'status', { statusKey: 'converted' }, 400);
    expect(await post(arun.token, lead, 'status', { statusKey: 'lost', reason: 'Bought elsewhere' })).toMatchObject({ statusKind: 'CLOSED', closedReason: 'Bought elsewhere' });
    expect((await post(arun.token, lead, 'calls', { outcome: 'INTERESTED' })).statusKey).toBe('lost');
    // The person comes back with something new: a new lead that knows the old one.
    const again = await crm.lead(arun.token, { phone: lead.phone, need: 'A table' });
    expect(again.id).not.toBe(lead.id);
    expect(again.otherLeads.map((one: Json) => one.id)).toEqual([lead.id]);
  });

  it('the same new number twice at the same moment is one person with two leads, and a double click is one lead', async () => {
    if (!E2E_DB_ENABLED) return;
    const phone = '9000077001';
    const both = await Promise.all([crm.lead(priya.token, { phone, need: 'A' }), crm.lead(arun.token, { phone: `+91 ${phone}`, need: 'B' }), crm.lead(crm.owner.token, { phone: `0${phone}`, need: 'C' })]);
    const rows = await crm.prisma.crmLead.findMany({ where: { id: { in: both.map((one) => one.id) } } });
    expect(new Set(rows.map((one) => one.personId)).size).toBe(1);
    expect(new Set(rows.map((one) => one.id)).size).toBe(3);
    expect(await crm.prisma.crmPerson.count({ where: { companyId: crm.owner.companyId, contactPoints: { none: {} }, contacts: { none: {} } } })).toBe(0);
    const twice = await Promise.all([crm.lead(priya.token, { phone: '9000077002' }), crm.lead(priya.token, { phone: '9000077002' })]);
    expect(twice[0].id).toBe(twice[1].id);
  });

  it('two people take a free lead at once: one has it', async () => {
    if (!E2E_DB_ENABLED) return;
    const free = await crm.lead(crm.owner.token, { owner: 'rule' });
    const take = (who: Person) => crm.send(who.token, 'post', `/crm/leads/${free.id}/owner`).send({ ownerId: who.id });
    const done = (await Promise.all([take(priya), take(arun)])).map((res) => res.status).sort();
    expect(done[0]).toBe(200);
    expect([404, 409]).toContain(done[1]);
  });

  it('refuses a shop the person does not work in, a source that is off, and keeps a landline as text', async () => {
    if (!E2E_DB_ENABLED) return;
    await crm.call(priya.token, 'post', '/crm/leads', 403, { name: 'X', sourceKey: 'walk_in', shopId: crm.shopB });
    await crm.call(priya.token, 'post', '/crm/leads', 400, { name: 'X', sourceKey: 'tv_advert', shopId: crm.shopA });
    await crm.call(priya.token, 'post', '/crm/leads', 400, { name: '   ', sourceKey: 'walk_in', shopId: crm.shopA });
    const [one, two] = [await crm.lead(priya.token, { phone: '044 2345 6789', need: 'A' }), await crm.lead(priya.token, { phone: '044 2345 6789', need: 'B' })];
    expect(one.phone).toBe('044 2345 6789');
    expect(two.contactId).not.toBe(one.contactId);
  });

  it('offers the customer that exists, in this shop only', async () => {
    if (!E2E_DB_ENABLED) return;
    const customer = (shopId: string, name: string) => crm.call(crm.owner.token, 'post', '/customers', 201, { customerName: name, phone: '+91 90000 88123', shopId });
    await customer(crm.shopB, 'Hidden In B');
    const first = await crm.lead(priya.token, { name: 'Old Friend', phone: '9000088123' });
    expect(await crm.call(priya.token, 'get', `/crm/leads/${first.id}/customers`, 200)).toEqual([]);
    const here = await customer(crm.shopA, 'Old Friend & Co');
    const refused = await post(priya.token, first, 'convert', {}, 409);
    expect(refused).toMatchObject({ code: 'CUSTOMER_EXISTS' });
    expect(JSON.stringify(refused)).not.toContain('Hidden In B');
    expect(await post(priya.token, first, 'convert', { customerId: here.id })).toMatchObject({ customerId: here.id, statusKey: 'converted' });
    await post(priya.token, await crm.lead(priya.token), 'quotations', { items: [{ productId: crm.owner.productId, quantity: 1, unitPrice: 1 }] }, 400);
  });

  it('a stop from before the CRM counts, and a stop said here reaches the documents', async () => {
    if (!E2E_DB_ENABLED) return;
    const of = (answers: Json[], channel: string, purpose: string) => answers.find((one) => one.channel === channel && one.purpose === purpose)!.state;
    const lead = await crm.lead(priya.token, { phone: '9000099123' });
    expect(of(lead.permissions, 'WHATSAPP', 'ENQUIRY')).toBe('YES');
    expect(of(lead.permissions, 'WHATSAPP', 'PROMOTION')).toBe('UNKNOWN');
    const customer = await crm.call(crm.owner.token, 'post', '/customers', 201, { customerName: 'Stopped Before', phone: '9000099123', shopId: crm.shopB });
    await crm.prisma.customerContactChannel.create({ data: { companyId: crm.owner.companyId, customerId: customer.id, channel: 'WHATSAPP', address: '919000099123', consentState: 'OPTED_OUT', consentAt: new Date() } });
    expect(of((await crm.call(priya.token, 'get', `/crm/leads/${lead.id}`, 200)).permissions, 'WHATSAPP', 'ENQUIRY')).toBe('NO');
    // Kept as evidence: no row can be changed.
    await post(priya.token, lead, 'permissions', { given: false, agreed: [{ channel: 'WHATSAPP', purpose: 'SERVICE' }], proof: 'Said so on the phone' });
    await expect(crm.prisma.crmContactPermission.updateMany({ where: { companyId: crm.owner.companyId }, data: { given: true } })).rejects.toThrow(/never changed/);
    const { stoppedInCrm } = await import('../src/common/contact/crm-stops');
    expect(await stoppedInCrm(crm.prisma, crm.owner.companyId, 'WHATSAPP', '90000 99123')).toBe(true);
    expect(await stoppedInCrm(crm.prisma, crm.owner.companyId, 'WHATSAPP', '919000099123')).toBe(true);
    expect(await stoppedInCrm(crm.prisma, crm.owner.companyId, 'WHATSAPP', '9000099124')).toBe(false);
  });

  it('two people press Convert at once: one customer; a product of another company is refused', async () => {
    if (!E2E_DB_ENABLED) return;
    const lead = await crm.lead(priya.token, { name: 'Convert Twice', phone: '9000055001' });
    const press = (token: string) => crm.send(token, 'post', `/crm/leads/${lead.id}/convert`).send({});
    expect((await Promise.all([press(priya.token), press(crm.owner.token)])).map((res) => res.status)).toEqual([200, 200]);
    expect(await crm.prisma.customer.count({ where: { shopId: crm.shopA, customerName: 'Convert Twice' } })).toBe(1);
    const other = await crmCompany(app);
    await post(priya.token, lead, 'quotations', { items: [{ productId: other.owner.productId, quantity: 1, unitPrice: 1 }] }, 400);
  });

  it('a corrected number leaves the person, with what was said about it', async () => {
    if (!E2E_DB_ENABLED) return;
    const lead = await crm.lead(priya.token, { name: 'Typo', phone: '9000055002' });
    await post(priya.token, lead, 'permissions', { given: false, agreed: [{ channel: 'WHATSAPP', purpose: 'ENQUIRY' }] });
    await crm.call(priya.token, 'patch', `/crm/leads/${lead.id}`, 200, { phone: '9000055003' });
    await crm.call(priya.token, 'patch', `/crm/leads/${lead.id}`, 400, { name: '' });
    const real = await crm.lead(priya.token, { name: 'The Real One', phone: '9000055002' });
    expect(real.contactId).not.toBe(lead.contactId);
    expect(real.permissions.find((one: Json) => one.channel === 'WHATSAPP' && one.purpose === 'ENQUIRY').state).toBe('NO');
    expect(await crm.call(priya.token, 'get', '/crm/leads/check?phone=9000055003', 200)).toMatchObject({ leads: [{ name: 'Typo' }] });
  });

  it('somebody who left the shop is not reminded of its leads', async () => {
    if (!E2E_DB_ENABLED) return;
    const leaver = await crm.person('Leo');
    await crm.lead(leaver.token, { name: 'Not For Leo', followUpAt: new Date(Date.now() - 60_000).toISOString() });
    await crm.prisma.companyMembership.updateMany({ where: { userId: leaver.id }, data: { status: 'REMOVED' } });
    await app.get(FollowUpReminders).run();
    await settleRelay(app, crm.owner.companyId);
    expect(await crm.prisma.notification.count({ where: { userId: leaver.id, title: { contains: 'Not For Leo' } } })).toBe(0);
  });

  it('merges two contacts of a shop, with their leads', async () => {
    if (!E2E_DB_ENABLED) return;
    const [one, two] = [await crm.lead(priya.token, { name: 'Asha', phone: '9000066001', need: 'A' }), await crm.lead(arun.token, { name: 'Asha M', phone: '9000066002', email: 'asha@example.com', need: 'B' })];
    await crm.call(crm.owner.token, 'post', '/crm/people/merge', 200, { keepId: one.contactId, otherId: two.contactId });
    const people = await crm.call(crm.owner.token, 'get', '/crm/people?q=Asha', 200);
    expect(people.items).toMatchObject([{ name: 'Asha', email: 'asha@example.com', leads: [{ need: 'B' }, { need: 'A' }] }]);
    // Both numbers are the same person now.
    expect((await crm.call(crm.owner.token, 'get', `/crm/leads/check?phone=9000066002&shopId=${crm.shopA}`, 200)).leads).toHaveLength(2);
  });
});
