import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { gstinCheckChar } from '../src/common/utils/gstin';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Overview = {
  registrations: { id: string; gstin: string; stateCode: string; isDefault: boolean; shops: { id: string }[] }[];
  itemTaxTemplates: { id: string; name: string; gstRate: string }[];
  hsnCodes: { code: string; itemTaxTemplateName: string | null }[];
  categories: { id: string; name: string }[];
  templates: { id: string; name: string; kind: string; components: { component: string; accountId: string }[] }[];
  rules: { kind: string; priority: number; supply: string; templateName: string }[];
};
type Preview = {
  supply: string;
  registration: { gstin: string } | null;
  template: { name: string } | null;
  missingComponents: string[];
  lines: { rateSource: string; gstRate: string; cgst: string; sgst: string; igst: string; cess: string; lineValue: string }[];
  totals: { tax: string; total: string };
};

const gstin = (stateAndPan: string) => `${stateAndPan}${gstinCheckChar(stateAndPan)}`;

/**
 * GST masters (accounting roadmap slice 4.1a): registrations and the shops under
 * them, rates as data with cess, HSN codes, templates and the rules that pick
 * them, set up with defaults when the books are; the preview shows how a
 * document would be taxed.
 */
describe('GST masters (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };

  it('sets up GST defaults with the books, resolves in-state and out-of-state, and taxes rates and cess from HSN codes', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const system = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
    await system(() => prisma.shop.update({ where: { id: ctx.shopId }, data: { taxId: null, gstRegistrationId: null } }));
    await activateBooks(app, ctx);

    // Defaults come with the books: the notified rates, in-state and out-of-state templates and a rule for each.
    let overview = ok<Overview>(await api.get('/api/v1/accounting/tax'));
    expect(overview.itemTaxTemplates.map((t) => t.name)).toEqual(['GST 0%', 'GST 0.25%', 'GST 3%', 'GST 5%', 'GST 12%', 'GST 18%', 'GST 28%', 'GST 40%']);
    expect(overview.categories.map((c) => c.name)).toEqual(['In-State', 'Out-of-State']);
    expect(overview.templates.find((t) => t.name === 'Output GST In-State')?.components.map((c) => c.component)).toEqual(['CGST', 'SGST', 'CESS']);
    expect(overview.rules.map((r) => [r.kind, r.priority, r.supply, r.templateName])).toEqual([
      ['SALES', 10, 'INTRA_STATE', 'Output GST In-State'],
      ['SALES', 20, 'INTER_STATE', 'Output GST Out-of-State'],
      ['PURCHASE', 10, 'INTRA_STATE', 'Input GST In-State'],
      ['PURCHASE', 20, 'INTER_STATE', 'Input GST Out-of-State'],
    ]);
    // Safe to run again.
    expect(ok<Record<string, number>>(await api.post('/api/v1/accounting/tax/seed-defaults').send({}))).toMatchObject({ rates: 0, categories: 0, templates: 0, rules: 0 });

    // Registrations: a valid GSTIN, once.
    const karnataka = gstin('29AAACW1234K1Z');
    const tamilNadu = gstin('33AAACW1234K1Z');
    const wrongCheck = `${karnataka.slice(0, 14)}${karnataka[14] === '0' ? '1' : '0'}`;
    expect((await api.post('/api/v1/accounting/tax/registrations').send({ gstin: wrongCheck })).status).toBe(400);
    const ka = ok<{ id: string; stateCode: string; isDefault: boolean }>(await api.post('/api/v1/accounting/tax/registrations').send({ gstin: karnataka.toLowerCase(), legalName: 'Welsolved Pvt Ltd' }));
    expect(ka).toMatchObject({ stateCode: '29', isDefault: true });
    expect((await api.post('/api/v1/accounting/tax/registrations').send({ gstin: karnataka })).status).toBe(409);
    const tn = ok<{ id: string }>(await api.post('/api/v1/accounting/tax/registrations').send({ gstin: tamilNadu }));
    // An inactive registration cannot become the default, and the default cannot be switched off.
    ok(await api.patch(`/api/v1/accounting/tax/registrations/${tn.id}`).send({ isActive: false }));
    expect((await api.patch(`/api/v1/accounting/tax/registrations/${tn.id}`).send({ isDefault: true })).status).toBe(400);
    expect((await api.patch(`/api/v1/accounting/tax/registrations/${ka.id}`).send({ isActive: false })).status).toBe(400);
    // The shop sells under the Karnataka GSTIN, which becomes its own.
    ok(await api.patch(`/api/v1/accounting/tax/shops/${ctx.shopId}/registration`).send({ gstRegistrationId: ka.id }));
    expect((await system(() => prisma.shop.findUniqueOrThrow({ where: { id: ctx.shopId }, select: { taxId: true } }))).taxId).toBe(karnataka);

    // Gold at 3% through its HSN chapter; a car at 28% plus 12% cess and ₹100 a unit.
    overview = ok<Overview>(await api.get('/api/v1/accounting/tax'));
    const rate = (name: string) => overview.itemTaxTemplates.find((t) => t.name === name)!.id;
    expect((await api.post('/api/v1/accounting/tax/item-tax-templates').send({ name: 'GST 10%', gstRate: 10 })).status).toBe(400);
    const car = ok<{ id: string }>(await api.post('/api/v1/accounting/tax/item-tax-templates').send({ name: 'GST 28% + cess', gstRate: 28, cessRate: 12, cessPerUnit: 100 }));
    ok(await api.post('/api/v1/accounting/tax/hsn-codes').send({ code: '7113', description: 'Jewellery', itemTaxTemplateId: rate('GST 3%') }));
    ok(await api.post('/api/v1/accounting/tax/hsn-codes').send({ code: '8703', description: 'Motor cars', itemTaxTemplateId: car.id }));
    expect((await api.post('/api/v1/accounting/tax/hsn-codes').send({ code: '7113' })).status).toBe(409);
    expect((await api.post('/api/v1/accounting/tax/hsn-codes').send({ code: '71A' })).status).toBe(400);

    const preview = (body: Record<string, unknown>) => api.post('/api/v1/accounting/tax/preview').send({ kind: 'SALES', shopId: ctx.shopId, ...body });
    // An unregistered customer: in-state, CGST + SGST.
    const local = ok<Preview>(await preview({ partyId: ctx.customerId, lines: [{ hsnCode: '71131910', quantity: 1, unitPrice: 100000 }] }));
    expect(local).toMatchObject({ supply: 'INTRA_STATE', registration: { gstin: karnataka }, template: { name: 'Output GST In-State' }, missingComponents: [] });
    expect(local.lines[0]).toMatchObject({ rateSource: 'HSN', gstRate: '3', cgst: '1500.00', sgst: '1500.00', igst: '0.00', lineValue: '103000.00' });
    // A Tamil Nadu customer: out-of-state, IGST; cess on the car.
    await system(() => prisma.customer.update({ where: { id: ctx.customerId }, data: { taxId: gstin('33AABCT1332L1Z') } }));
    const interstate = ok<Preview>(await preview({ partyId: ctx.customerId, lines: [{ hsnCode: '7113', quantity: 1, unitPrice: 100000 }, { hsnCode: '87032291', quantity: 2, unitPrice: 500000 }] }));
    expect(interstate).toMatchObject({ supply: 'INTER_STATE', template: { name: 'Output GST Out-of-State' }, missingComponents: [] });
    expect(interstate.lines.map((l) => [l.igst, l.cess])).toEqual([
      ['3000.00', '0.00'],
      // 1,000,000 × 28% = 280,000; cess 12% = 120,000 + 2 × 100.
      ['280000.00', '120200.00'],
    ]);
    expect(interstate.totals).toMatchObject({ tax: '403200.00', total: '1503200.00' });
    // A line's own rate wins; a product without an HSN entry uses its own rate.
    const own = ok<Preview>(await preview({ partyStateCode: '29', lines: [{ hsnCode: '7113', quantity: 1, unitPrice: 100, gstRate: 18 }, { productId: ctx.productId, quantity: 1, unitPrice: 100 }] }));
    expect(own.lines.map((l) => l.rateSource)).toEqual(['LINE', 'PRODUCT']);

    // A rule for unregistered buyers ahead of the in-state one, on a template without cess: the preview says cess has no account.
    const accounts = overview.templates.find((t) => t.name === 'Output GST In-State')!.components;
    const b2c = ok<{ id: string }>(
      await api.post('/api/v1/accounting/tax/templates').send({ name: 'B2C Output', kind: 'SALES', components: accounts.filter((c) => c.component !== 'CESS').map(({ component, accountId }) => ({ component, accountId })) }),
    );
    const purchaseTemplate = overview.templates.find((t) => t.kind === 'PURCHASE')!;
    expect((await api.post('/api/v1/accounting/tax/rules').send({ kind: 'SALES', priority: 5, taxTemplateId: purchaseTemplate.id })).status).toBe(400);
    ok(await api.post('/api/v1/accounting/tax/rules').send({ kind: 'SALES', priority: 5, supply: 'INTRA_STATE', partyRegistered: 'UNREGISTERED', taxTemplateId: b2c.id }));
    const walkIn = ok<Preview>(await preview({ lines: [{ hsnCode: '8703', quantity: 1, unitPrice: 1000 }] }));
    expect(walkIn).toMatchObject({ supply: 'INTRA_STATE', template: { name: 'B2C Output' }, missingComponents: ['CESS'] });
    // Switch that template off: its rule is passed over and the in-state rule applies again.
    ok(await api.patch(`/api/v1/accounting/tax/templates/${b2c.id}`).send({ isActive: false }));
    expect(ok<Preview>(await preview({ lines: [{ hsnCode: '8703', quantity: 1, unitPrice: 1000 }] }))).toMatchObject({ template: { name: 'Output GST In-State' }, missingComponents: [] });

    // Purchases from the Tamil Nadu supplier: input IGST.
    await system(() => prisma.supplier.update({ where: { id: ctx.supplierId }, data: { taxId: gstin('33AAFCS5678M1Z') } }));
    const purchase = ok<Preview>(await api.post('/api/v1/accounting/tax/preview').send({ kind: 'PURCHASE', shopId: ctx.shopId, partyId: ctx.supplierId, lines: [{ quantity: 1, unitPrice: 1000, gstRate: 18 }] }));
    expect(purchase).toMatchObject({ supply: 'INTER_STATE', template: { name: 'Input GST Out-of-State' } });
    expect(purchase.lines[0].igst).toBe('180.00');

    // The products' HSN codes join the list with their products' rate.
    await system(() => prisma.product.update({ where: { id: ctx.productId }, data: { hsnCode: '61091000', gstRate: 5 } }));
    const imported = ok<{ created: number }>(await api.post('/api/v1/accounting/tax/hsn-codes/import-from-products').send({}));
    expect(imported.created).toBeGreaterThanOrEqual(1);
    overview = ok<Overview>(await api.get('/api/v1/accounting/tax'));
    expect(overview.hsnCodes.find((h) => h.code === '61091000')?.itemTaxTemplateName).toBe('GST 5%');
    expect(overview.registrations.find((r) => r.id === ka.id)?.shops.map((s) => s.id)).toEqual([ctx.shopId]);
  });
});
