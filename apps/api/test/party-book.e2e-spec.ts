import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PrismaService } from '../src/prisma/prisma.service';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Address = { id: string; label: string; isBilling: boolean; isShipping: boolean; isDefaultShipping: boolean; gstin: string | null; state: string | null };
type Contact = { id: string; name: string; isPrimary: boolean; email: string | null };

/** B2.3a: more addresses and contacts for customers and suppliers; the party's own address comes first. */
describe('party addresses and contacts (e2e)', () => {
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

  it("keeps a customer's main address first, adds others with their own GSTIN, and one default shipping address", async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    ok(await api.patch(`/api/v1/customers/${ctx.customerId}`).send({ street: '12 MG Road', city: 'Bengaluru', state: 'Karnataka', taxId: '29AAGCB7383J1Z4' }));

    const base = `/api/v1/customers/${ctx.customerId}`;
    const warehouse = ok<Address>(await api.post(`${base}/addresses`).send({ label: 'Warehouse', line1: 'Plot 4, MIDC', city: 'Pune', state: 'Maharashtra', gstin: '27aapfu0939f1zv', isDefaultShipping: true }));
    expect(warehouse).toMatchObject({ isShipping: true, isBilling: false, isDefaultShipping: true, gstin: '27AAPFU0939F1ZV' });
    const branch = ok<Address>(await api.post(`${base}/addresses`).send({ label: 'Branch', line1: 'Salt Lake', state: 'West Bengal', isBilling: true, isShipping: true, isDefaultShipping: true }));
    const book = ok<{ main: { line1: string; gstin: string; state: string }; addresses: Address[] }>(await api.get(`${base}/addresses`));
    expect(book.main).toMatchObject({ line1: '12 MG Road', state: 'Karnataka', gstin: '29AAGCB7383J1Z4' });
    // One default shipping address: the new one took over.
    expect(book.addresses.filter((a) => a.isDefaultShipping).map((a) => a.id)).toEqual([branch.id]);

    // An address is for something, its GSTIN is real, and the default ships.
    expect((await api.post(`${base}/addresses`).send({ label: 'Nothing', line1: 'x', isBilling: false, isShipping: false })).status).toBe(400);
    expect((await api.post(`${base}/addresses`).send({ label: 'Bad', line1: 'x', gstin: '29ABCDE1234F1Z9' })).status).toBe(400);
    expect((await api.patch(`/api/v1/customers/addresses/${warehouse.id}`).send({ isShipping: false, isBilling: true, isDefaultShipping: true })).status).toBe(400);
    expect(ok<Address>(await api.patch(`/api/v1/customers/addresses/${warehouse.id}`).send({ label: 'Main warehouse' })).label).toBe('Main warehouse');
    ok(await api.delete(`/api/v1/customers/addresses/${branch.id}`));
    expect(ok<{ addresses: Address[] }>(await api.get(`${base}/addresses`)).addresses.map((a) => a.id)).toEqual([warehouse.id]);

    // Contacts: one primary.
    const priya = ok<Contact>(await api.post(`${base}/contacts`).send({ name: 'Priya Nair', designation: 'Purchase manager', email: 'PRIYA@Example.com', isPrimary: true }));
    expect(priya).toMatchObject({ email: 'priya@example.com', isPrimary: true });
    const ravi = ok<Contact>(await api.post(`${base}/contacts`).send({ name: 'Ravi', isPrimary: true }));
    const contacts = ok<Contact[]>(await api.get(`${base}/contacts`));
    expect(contacts.filter((c) => c.isPrimary).map((c) => c.id)).toEqual([ravi.id]);
    expect((await api.post(`${base}/contacts`).send({ name: 'No mail', email: 'not-an-email' })).status).toBe(400);
  });

  it('gives suppliers the same, and keeps customer and supplier routes apart', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const siteA = ok<Address>(await api.post(`/api/v1/suppliers/${ctx.supplierId}/addresses`).send({ label: 'Factory', line1: 'GIDC', state: 'Gujarat', isBilling: true }));
    const rep = ok<Contact>(await api.post(`/api/v1/suppliers/${ctx.supplierId}/contacts`).send({ name: 'Sales rep' }));
    expect(ok<{ addresses: Address[] }>(await api.get(`/api/v1/suppliers/${ctx.supplierId}/addresses`)).addresses.map((a) => a.id)).toEqual([siteA.id]);
    // A customer route never reaches a supplier's address or contact.
    expect((await api.patch(`/api/v1/customers/addresses/${siteA.id}`).send({ label: 'x' })).status).toBe(404);
    expect((await api.delete(`/api/v1/customers/contacts/${rep.id}`)).status).toBe(404);
  });

  it("keeps each company's address books to itself", async () => {
    if (!E2E_DB_ENABLED) return;
    const a = await seedWorkflowMasterData(app);
    const b = await seedWorkflowMasterData(app);
    const apiA = authed(app, a.token);
    const apiB = authed(app, b.token);
    const address = ok<Address>(await apiA.post(`/api/v1/customers/${a.customerId}/addresses`).send({ label: 'Depot', line1: 'A street' }));
    expect((await apiB.get(`/api/v1/customers/${a.customerId}/addresses`)).status).toBe(404);
    expect((await apiB.post(`/api/v1/customers/${a.customerId}/addresses`).send({ label: 'x', line1: 'y' })).status).toBe(404);
    expect((await apiB.patch(`/api/v1/customers/addresses/${address.id}`).send({ label: 'Taken' })).status).toBe(404);
    expect((await apiB.get(`/api/v1/suppliers/${a.supplierId}/contacts`)).status).toBe(404);

    const asB = <T>(fn: () => Promise<T>) => TenantContext.run({ companyId: b.companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
    expect(await asB(() => prisma.partyAddress.findUnique({ where: { id: address.id } }))).toBeNull();
    const protectedTables = await prisma.$queryRaw<{ relname: string }[]>`
      SELECT relname FROM pg_class WHERE relname IN ('party_addresses', 'party_contacts') AND relrowsecurity AND relforcerowsecurity ORDER BY relname`;
    expect(protectedTables.map((r) => r.relname)).toEqual(['party_addresses', 'party_contacts']);
  });
});
