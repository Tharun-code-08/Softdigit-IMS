import type { INestApplication } from '@nestjs/common';
import { STARTER_SETUP, type CrmSetup } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

const status = (key: string, name: string, kind: CrmSetup['statuses'][number]['kind'] = 'WORKING') => ({ key, name, kind, active: true });
const field = (key: string, label: string, type: CrmSetup['fields'][number]['type'], choices: string[] = []) => ({ key, label, type, choices, active: true });
const off = <T extends { key: string; active: boolean }>(rows: T[], ...keys: string[]) => rows.map((one) => (keys.includes(one.key) ? { ...one, active: false } : one));

/** The questions of the starter pack stay, not needed any more: a key that leads may use is never removed. */
const asks = (...needed: { key: string; label: string }[]) => [...needed.map((one) => ({ ...one, needed: true })), ...STARTER_SETUP.questions.filter((one) => !needed.some((other) => other.key === one.key)).map((one) => ({ ...one, needed: false }))];

/** A wholesaler sells to shops: whoever has a GSTIN and says how much a month is a lead worth working. */
const WHOLESALE: Partial<CrmSetup> = {
  pack: 'wholesale',
  statuses: [...STARTER_SETUP.statuses.map((one) => (one.key === 'qualified' ? { ...one, name: 'Trade account ready' } : one)), status('price_list_sent', 'Price list sent'), status('credit_check', 'Credit check')],
  sources: [...off(STARTER_SETUP.sources, 'walk_in'), { key: 'field_visit', name: 'Field visit', active: true }],
  questions: asks({ key: 'need', label: 'Need is clear' }, { key: 'monthly_volume', label: 'Volume a month' }),
  fields: [field('credit_days', 'Credit days wanted', 'number'), field('buyer_type', 'Kind of buyer', 'choice', ['Retailer', 'Distributor'])],
  conversion: { keepSalesPerson: true, askGstin: true, startQuotation: true, customerGroupId: null },
};
/** A manufacturer quotes to a drawing, over weeks, and the whole sales office works together. */
const MANUFACTURING: Partial<CrmSetup> = {
  pack: 'manufacturing',
  statuses: [...off(STARTER_SETUP.statuses, 'nurturing'), status('drawing_received', 'Drawing received'), status('sample_sent', 'Sample sent')],
  sources: [{ key: 'tender', name: 'Tender', active: true }, ...STARTER_SETUP.sources],
  questions: asks({ key: 'need', label: 'Need is clear' }, { key: 'needed_by', label: 'Delivery date given' }, { key: 'drawing_no', label: 'Drawing number' }),
  fields: [field('material', 'Material', 'choice', ['Steel', 'Aluminium']), field('sample', 'Sample needed', 'yes_no')],
  conversion: { keepSalesPerson: false, askGstin: true, startQuotation: false, customerGroupId: null },
  shopSeesAll: true,
};

type Business = { name: string; setup: Partial<CrmSetup>; source: string; answers: Json; open: string[]; late: Json; step: string; colleagueSees: boolean; keepsSeller: boolean };
const BUSINESSES: Business[] = [
  { name: 'retail', setup: {}, source: 'walk_in', answers: {}, open: ['Budget given', 'Delivery date given'], late: { budget: '45000', neededBy: '2027-03-01' }, step: 'nurturing', colleagueSees: false, keepsSeller: true },
  { name: 'wholesale', setup: WHOLESALE, source: 'field_visit', answers: { credit_days: 30, buyer_type: 'Retailer' }, open: ['Volume a month'], late: { answers: { monthly_volume: '500 boxes' } }, step: 'price_list_sent', colleagueSees: false, keepsSeller: true },
  { name: 'manufacturing', setup: MANUFACTURING, source: 'tender', answers: { material: 'Steel' }, open: ['Delivery date given', 'Drawing number'], late: { neededBy: '2027-03-01', answers: { drawing_no: 'D-1042 rev B' } }, step: 'drawing_received', colleagueSees: true, keepsSeller: false },
];

/** The same program for three kinds of business: only the setup differs (#1091). */
describe.each(BUSINESSES)('the way of a lead at a $name company (e2e)', ({ setup, source, answers, open, late, step, colleagueSees, keepsSeller }) => {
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
    await crm.prisma.salesPerson.create({ data: { companyId: crm.owner.companyId, name: 'Priya', userId: priya.id } });
    if (Object.keys(setup).length > 0) await crm.publish(setup);
  });
  afterAll(async () => { if (app) await app.close(); });

  it('goes from the first question to a quotation', async () => {
    if (!E2E_DB_ENABLED) return;
    const phone = `98${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
    const lead = await crm.lead(priya.token, { name: 'Ganesh', organisation: 'Ganesh Agencies', phone, sourceKey: source, answers });
    const path = `/crm/leads/${lead.id}`;
    expect(lead).toMatchObject({ statusKey: 'assigned', sourceKey: source, answers });
    expect(lead.questions.filter((one: Json) => one.needed && !one.answered).map((one: Json) => one.label)).toEqual(open);
    await crm.call(arun.token, 'get', path, colleagueSees ? 200 : 404);

    // Spoken to, but not everything is known: contacted. Then the last answers come: qualified.
    expect((await crm.call(priya.token, 'post', `${path}/calls`, 200, { outcome: 'INTERESTED' })).statusKey).toBe('contacted');
    expect((await crm.call(priya.token, 'post', `${path}/status`, 200, { statusKey: step })).statusKey).toBe(step);
    expect((await crm.call(priya.token, 'patch', path, 200, late)).statusKey).toBe('qualified');

    const board = await crm.call(priya.token, 'get', '/crm/leads/board', 200);
    expect(board.map((one: Json) => one.key)).toContain(step);
    expect(board.find((one: Json) => one.key === 'qualified').items.map((one: Json) => one.id)).toEqual([lead.id]);
    const file = (await crm.send(crm.owner.token, 'get', '/crm/leads/export')).text;
    for (const one of setup.fields ?? []) expect(file).toContain(one.label);

    const won = await crm.call(priya.token, 'post', `${path}/convert`, 200, { gstin: '33AAACH7409R1Z8' });
    expect(won).toMatchObject({ statusKind: 'CONVERTED', customerId: expect.any(String) });
    const customer = await crm.prisma.customer.findUniqueOrThrow({ where: { id: won.customerId }, include: { salesPerson: true } });
    expect({ tax: customer.taxId, seller: customer.salesPerson?.name ?? null }).toEqual({ tax: '33AAACH7409R1Z8', seller: keepsSeller ? 'Priya' : null });
    await crm.call(priya.token, 'post', `${path}/quotations`, 201, { items: [{ productId: crm.owner.productId, quantity: 10, unitPrice: 120 }] });
    expect(await crm.call(priya.token, 'get', `${path}/quotations`, 200)).toHaveLength(1);
  });

  it('takes no source that is off and no answer that is not on the list', async () => {
    if (!E2E_DB_ENABLED) return;
    const bad = (more: Json) => crm.call(priya.token, 'post', '/crm/leads', 400, { name: 'X', need: 'x', shopId: crm.shopA, sourceKey: source, ...more });
    await bad({ sourceKey: setup === WHOLESALE ? 'walk_in' : 'nothing' });
    await bad({ answers: setup.fields ? { [setup.fields.find((one) => one.type === 'choice')!.key]: 'Gold' } : { unknown: 'x' } });
  });
});
