import type { INestApplication } from '@nestjs/common';
import request = require('supertest');
import type { Response } from 'supertest';
import { ConfigDraftService } from '../src/common/config/config-draft.service';
import { ConfigPublishService } from '../src/common/config/config-publish.service';
import { CustomFieldService } from '../src/common/config/custom-field.service';
import type { ModuleKey } from '../src/common/config/module-registry';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { grLineItem, todayDateString, tomorrowDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { receive } from './helpers/report-fixture';
import { seedWorkflowMasterData, WORKFLOW_OWNER_PASSWORD, type WorkflowContext } from './helpers/workflow-fixture';

type Row = { id: string; customFields?: Record<string, unknown> | null };
type Refusal = { status: number; code?: string; paths: string[] };
type Doc = { module: ModuleKey; url: string; standard: Record<string, unknown>; missing: string[]; body: () => Record<string, unknown>; canChange: boolean };

/** One required field of each kind. The grade has a default, and an option that is no longer offered. */
const KINDS = [
  { fieldKey: 'rack_label', label: 'Rack label', fieldType: 'text', validation: { maxLength: 20 } },
  { fieldKey: 'boxes', label: 'Boxes', fieldType: 'number', validation: { min: 1, max: 999 } },
  { fieldKey: 'checked_on', label: 'Checked on', fieldType: 'date' },
  { fieldKey: 'fragile', label: 'Fragile', fieldType: 'boolean' },
  { fieldKey: 'grade', label: 'Grade', fieldType: 'select', defaultValue: 'a', options: [{ value: 'a', label: 'Grade A' }, { value: 'b', label: 'Grade B' }, { value: 'old', label: 'Old grade', archived: true }] },
  { fieldKey: 'handling', label: 'Handling', fieldType: 'multiselect', options: [{ value: 'dry', label: 'Keep dry' }, { value: 'cold', label: 'Keep cold' }] },
];
/** What a phone sends for them: a number as a number, a day as YYYY-MM-DD, "no" as false. */
const ANSWERS = { rack_label: 'R-12', boxes: 3, checked_on: '2027-01-01', fragile: false, grade: 'b', handling: ['dry', 'cold'] };
const ownPath = (key: string) => `customFields.${key}`;
const ALL = KINDS.map((field) => ownPath(field.fieldKey)).sort();
const WITHOUT_DEFAULT = ALL.filter((path) => path !== ownPath('grade'));

/**
 * A company that asks for a field of its own of every kind on all eight records, and for every standard field a phone can
 * fill: each record is refused with the name of every field that is missing, and saved with the body the phone app builds.
 */
describe("Phone: a company's own fields on all eight records (e2e)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ctx: WorkflowContext;
  let phone: Awaited<ReturnType<typeof onPhone>>;
  jest.setTimeout(300_000);
  const savedMfa = process.env.MFA_REQUIRED_ROLES;
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const refusal = (res: Response): Refusal => {
    const error = (res.body as { error?: { code?: string; details?: { path: string }[] } }).error;
    // A value that does not fit is named for that, and as missing.
    return { status: res.status, code: error?.code, paths: [...new Set((error?.details ?? []).map((issue) => issue.path))].sort() };
  };

  /** The company's owner, signed in on the phone app. */
  async function onPhone(of: WorkflowContext) {
    const headers = { 'X-Client': 'mobile-app', 'X-App-Version': '1.0.0', 'X-Device-Id': `own-${uniqueCode('D')}`, 'X-Device-Name': 'Pixel' };
    const session = ok<{ accessToken: string }>(await request(app.getHttpServer()).post('/api/v1/auth/mobile/login').set(headers).send({ email: of.user.email, password: WORKFLOW_OWNER_PASSWORD }));
    return request.agent(app.getHttpServer()).set({ ...headers, Authorization: `Bearer ${session.accessToken}` });
  }

  const publish = (of: WorkflowContext) => app.get(ConfigPublishService).publish({ companyId: of.companyId, expectedBaseVersion: 0, actorId: of.user.id });

  const documents = (): Doc[] => {
    const today = todayDateString();
    const line = { productId: ctx.productId, uom: 'PCS' };
    const code = () => uniqueCode('OWN').slice(0, 30);
    return [
      {
        module: 'products', url: 'products', canChange: true,
        standard: { hsnCode: '84145190', materialGroup: 'Small appliances', drawingReference: 'TF-400', brand: 'Breeze' },
        missing: ['brand', 'drawingReference', 'hsnCode', 'materialGroup'],
        body: () => ({ productCode: code(), description: 'Table fan', uom: 'PCS', category: 'e2e', purchasePrice: 10, sellingPrice: 20, plants: [{ shopId: ctx.shopId, openingStock: 0, minStockLevel: 0 }] }),
      },
      { module: 'customers', url: 'customers', canChange: true, standard: {}, missing: [], body: () => { const c = code(); return { customerCode: c, customerName: `C ${c}`, email: `${c.toLowerCase()}@e2e.local`, phone: '+919800000011', shopId: ctx.shopId }; } },
      { module: 'suppliers', url: 'suppliers', canChange: true, standard: {}, missing: [], body: () => { const c = code(); return { supplierCode: c, supplierName: `S ${c}`, email: `s-${c.toLowerCase()}@e2e.local`, phone: '+919800000012' }; } },
      {
        module: 'purchase-orders', url: 'purchase-orders', canChange: true,
        standard: { remarks: 'Deliver to gate 2', items: [{ productId: ctx.productId, orderQty: 2, rate: 10, lineDescription: 'Fan', lineCategory: 'Goods' }] },
        missing: ['items.0.lineCategory', 'items.0.lineDescription', 'remarks'],
        body: () => ({ poDate: today, shopId: ctx.shopId, supplier: 'Own Fields Supplier', items: [{ productId: ctx.productId, orderQty: 2, rate: 10 }] }),
      },
      {
        module: 'sales', url: 'sales-orders', canChange: true,
        standard: { expectedDate: tomorrowDateString(), remarks: 'Ring twice' },
        missing: ['expectedDate', 'remarks'],
        body: () => ({ shopId: ctx.shopId, customerId: ctx.customerId, orderDate: today, items: [{ ...line, quantity: 1, unitPrice: 10 }] }),
      },
      {
        module: 'invoices', url: 'invoices', canChange: false,
        standard: { dueDate: tomorrowDateString(), remarks: 'With thanks' },
        missing: ['dueDate', 'remarks'],
        body: () => ({ shopId: ctx.shopId, customerId: ctx.customerId, invoiceDate: today, items: [{ ...line, quantity: 1, unitPrice: 10 }] }),
      },
      {
        module: 'goods-receipts', url: 'goods-receipts', canChange: true, standard: {}, missing: [],
        body: () => ({ grDate: today, shopId: ctx.shopId, supplierName: 'Own Fields Supplier', items: [grLineItem({ productId: ctx.productId, storageLocationId: ctx.storageLocationId, quantity: 1, purchaseRate: 5 })] }),
      },
      { module: 'goods-issues', url: 'goods-issues', canChange: true, standard: {}, missing: [], body: () => ({ giDate: today, shopId: ctx.shopId, issueType: 'Sample', issueReason: 'Sample', items: [{ ...line, quantity: 1 }] }) },
    ];
  };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.MFA_REQUIRED_ROLES = '';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    ctx = await seedWorkflowMasterData(app);
    // Before the rules: stock to issue, and the product, supplier and customer of the fixture, which hold no such values.
    await receive(app, ctx, ctx.productId, 20, 5);

    const standard: Partial<Record<ModuleKey, string[]>> = {
      products: ['hsnCode', 'materialGroup', 'drawingReference', 'brand'],
      'purchase-orders': ['remarks', 'lineDescription', 'lineCategory'],
      sales: ['expectedDate', 'remarks'],
      invoices: ['dueDate', 'remarks'],
    };
    for (const [moduleKey, mandatoryFields] of Object.entries(standard)) await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey: moduleKey as ModuleKey, config: { mandatoryFields }, actorId: ctx.user.id });
    for (const { module: moduleKey } of documents()) {
      for (const [index, field] of KINDS.entries()) await app.get(CustomFieldService).create(ctx.companyId, { ...field, moduleKey, required: true, sortOrder: index });
    }
    // One more on customers that may stay empty, though it has a default.
    await app.get(CustomFieldService).create(ctx.companyId, { moduleKey: 'customers', fieldKey: 'origin', label: 'Origin', fieldType: 'text', defaultValue: 'local', sortOrder: 9 });
    await publish(ctx);
    phone = await onPhone(ctx);
  });

  afterAll(async () => {
    process.env.MFA_REQUIRED_ROLES = savedMfa;
    if (app) await app.close();
  });

  it('tells the phone which fields there are', async () => {
    if (!E2E_DB_ENABLED) return;
    const config = ok<{ modules: Record<string, { config: { mandatoryFields: string[]; customFields: { fieldKey: string; fieldType: string; required: boolean; writable: boolean }[] } }> }>(await phone.get('/api/v1/me/config'));
    for (const { module } of documents()) {
      const own = config.modules[module].config.customFields.filter((field) => field.required);
      expect({ module, kinds: own.map((field) => field.fieldType), writable: own.every((field) => field.writable) }).toEqual({ module, kinds: KINDS.map((field) => field.fieldType), writable: true });
    }
    expect(config.modules.sales.config.mandatoryFields).toEqual(['expectedDate', 'remarks']);
  });

  it('refuses each new record with the name of every field it lacks, then saves it and gives the values back', async () => {
    if (!E2E_DB_ENABLED) return;
    for (const { url, standard, missing, body, canChange } of documents()) {
      const path = `/api/v1/${url}`;
      // First the standard fields, then the company's own. A field with a default is filled in by the server.
      if (missing.length) expect({ url, ...refusal(await phone.post(path).send(body())) }).toEqual({ url, status: 422, code: 'MANDATORY_FIELDS_MISSING', paths: missing });
      expect({ url, ...refusal(await phone.post(path).send({ ...body(), ...standard })) }).toEqual({ url, status: 422, code: 'CUSTOM_FIELDS_INVALID', paths: WITHOUT_DEFAULT });
      const wrong = { ...ANSWERS, rack_label: 'x'.repeat(21), boxes: '3', checked_on: '01-01-2027', grade: 'old', handling: ['dry', 'dry'], other: 1 };
      expect({ url, ...refusal(await phone.post(path).send({ ...body(), ...standard, customFields: wrong })) }).toEqual({
        url, status: 422, code: 'CUSTOM_FIELDS_INVALID', paths: ['boxes', 'checked_on', 'grade', 'handling', 'other', 'rack_label'].map(ownPath),
      });

      const made = ok<Row>(await phone.post(path).set('X-Idempotency-Key', uniqueCode('own')).send({ ...body(), ...standard, customFields: ANSWERS }));
      const read = async () => ok<Row>(await phone.get(`${path}/${made.id}`)).customFields;
      expect({ url, values: await read() }).toEqual({ url, values: { ...ANSWERS, ...(url === 'customers' ? { origin: 'local' } : {}) } });
      if (!canChange) continue;
      // Only what was changed is sent; the rest stays.
      ok(await phone.patch(`${path}/${made.id}`).send({ customFields: { boxes: 4 } }));
      expect({ url, values: await read() }).toMatchObject({ url, values: { ...ANSWERS, boxes: 4 } });
      expect({ url, ...refusal(await phone.patch(`${path}/${made.id}`).send({ customFields: { handling: [] } })) }).toEqual({ url, status: 422, code: 'CUSTOM_FIELDS_INVALID', paths: [ownPath('handling')] });
    }
  });

  it('asks for the fields when an older record is changed, also when they are not in the request', async () => {
    if (!E2E_DB_ENABLED) return;
    const customer = `/api/v1/customers/${ctx.customerId}`;
    expect(refusal(await phone.patch(customer).send({ city: 'Chennai' }))).toEqual({ status: 422, code: 'CUSTOM_FIELDS_INVALID', paths: ALL });
    const saved = ok<Row & { city: string }>(await phone.patch(customer).send({ city: 'Chennai', customFields: ANSWERS }));
    expect(saved).toMatchObject({ city: 'Chennai', customFields: ANSWERS });
    ok(await phone.patch(customer).send({ city: 'Madurai' }));
  });

  it('keeps a default empty once it was cleared', async () => {
    if (!E2E_DB_ENABLED) return;
    const { body } = documents().find((doc) => doc.url === 'customers')!;
    const made = ok<Row>(await phone.post('/api/v1/customers').send({ ...body(), customFields: { ...ANSWERS, origin: null } }));
    ok(await phone.patch(`/api/v1/customers/${made.id}`).send({ city: 'Salem' }));
    expect(ok<Row>(await phone.get(`/api/v1/customers/${made.id}`)).customFields).toEqual(ANSWERS);
  });

  it('takes a hidden field out of what is sent and of what is answered', async () => {
    if (!E2E_DB_ENABLED) return;
    const hiding = await seedWorkflowMasterData(app);
    await app.get(ConfigDraftService).create({ companyId: hiding.companyId, moduleKey: 'products', config: { mandatoryFields: [], hiddenFields: ['brand'] }, actorId: hiding.user.id });
    await publish(hiding);
    const api = await onPhone(hiding);
    const product = ok<Row>(
      await api.post('/api/v1/products').send({ productCode: uniqueCode('HID').slice(0, 30), description: 'Hidden brand', uom: 'PCS', category: 'e2e', brand: 'Breeze', purchasePrice: 1, sellingPrice: 2, plants: [{ shopId: hiding.shopId, openingStock: 0, minStockLevel: 0 }] }),
    );
    expect(ok<object>(await api.get(`/api/v1/products/${product.id}`))).not.toHaveProperty('brand');
    expect(await asSystem(() => prisma.product.findUniqueOrThrow({ where: { id: product.id }, select: { brand: true } }))).toEqual({ brand: null });
  });
});
