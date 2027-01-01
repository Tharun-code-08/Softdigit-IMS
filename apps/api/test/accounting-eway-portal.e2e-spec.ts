import { randomBytes } from 'crypto';
import type { INestApplication } from '@nestjs/common';
import type { Response } from 'supertest';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { gstinCheckChar } from '../src/common/utils/gstin';
import { MockGstPortalProvider } from '../src/modules/compliance/gsp/mock-gst-portal.provider';
import { PrismaService } from '../src/prisma/prisma.service';
import { activateBooks } from './helpers/accounting-books';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { authed, todayDateString, uniqueCode, unwrap } from './helpers/e2e-http';
import { seedWorkflowMasterData } from './helpers/workflow-fixture';

type Invoice = { id: string; invoiceNumber: string };
type Portal = { enabled: boolean; gstin: string | null; provider: string | null; testOnly: boolean };
type EwayBill = {
  id: string;
  status: string;
  ewayBillNumber: string;
  provider: string | null;
  fromGstin: string | null;
  fromPlace: string | null;
  fromPincode: string | null;
  toPincode: string | null;
  toStateCode: string | null;
  vehicleNumber: string | null;
  validUpto: string | null;
  cancelReason: string | null;
  transporterId?: string | null;
  transporterGstin?: string | null;
  transporterName?: string | null;
  portal?: Portal | null;
};

const gstin = (stateAndPan: string) => `${stateAndPan}${gstinCheckChar(stateAndPan)}`;

/**
 * E-way bills through the mock GST portal provider (accounting roadmap slice 4.5b): switched on per GSTIN once its
 * credentials verify; a draft made from an invoice takes the registration's city and PIN code, is generated on the
 * portal (number, validity), has its vehicle changed there and is cancelled there; a local cancel and voiding its
 * invoice are refused while it is live; an incomplete draft or a second bill for the same invoice is refused; with
 * the switch off, numbers are recorded by hand as before.
 */
describe('E-way bills through the GST portal (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  jest.setTimeout(300_000);
  const saved = { keys: process.env.SECRET_VAULT_KEYS, active: process.env.SECRET_VAULT_ACTIVE_KEY };

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.SECRET_VAULT_KEYS = `e2e1:${randomBytes(32).toString('base64')}`;
    process.env.SECRET_VAULT_ACTIVE_KEY = 'e2e1';
    app = await createE2eApp();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    if (app) await app.close();
    process.env.SECRET_VAULT_KEYS = saved.keys;
    process.env.SECRET_VAULT_ACTIVE_KEY = saved.active;
  });

  const ok = <T>(res: Response): T => {
    if (res.status >= 300) throw new Error(`${res.request.method} ${res.request.url} → ${res.status}: ${JSON.stringify(res.body)}`);
    return unwrap<T>(res.body);
  };
  const asSystem = <T>(fn: () => Promise<T>) => TenantContext.runWithSystemAccess(fn);
  const messageOf = (res: Response) => String(res.body?.error?.message ?? res.body?.message ?? '');

  it('generates, re-vehicles and cancels e-way bills on the portal, and keeps hand-recorded numbers working', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    const today = todayDateString();
    await activateBooks(app, ctx);

    const ownGstin = gstin('29AAACW1234K1Z');
    const registration = ok<{ id: string }>(
      await api.post('/api/v1/accounting/tax/registrations').send({ gstin: ownGstin, legalName: 'Welsolved Retail Pvt Ltd', address: '12 MG Road', location: 'Bengaluru', pincode: '560001' }),
    );
    ok(await api.patch(`/api/v1/accounting/tax/shops/${ctx.shopId}/registration`).send({ gstRegistrationId: registration.id }));
    const portal = `/api/v1/accounting/gst-portal/registrations/${registration.id}`;

    // Not before the credentials verify.
    const early = await api.patch(`${portal}/ewaybills`).send({ enabled: true });
    expect(early.status).toBe(400);
    expect(messageOf(early)).toContain('Save the GST portal credentials and verify them.');
    ok(await api.put(`${portal}/credentials`).send({ provider: 'MOCK', username: 'welsolved_api', password: `mock-${randomBytes(6).toString('hex')}` }));
    expect(ok<{ ewaybillEnabled: boolean; ewaybillMissing: string[] }>(await api.patch(`${portal}/ewaybills`).send({ enabled: true }))).toMatchObject({ ewaybillEnabled: true, ewaybillMissing: [] });

    const newCustomer = (name: string, data: { taxId?: string; street?: string; city?: string; postalCode?: string; state?: string }) =>
      asSystem(() => prisma.customer.create({ data: { shopId: ctx.shopId, customerCode: uniqueCode('C'), customerName: `${name} ${uniqueCode('')}`, ...data } }));
    const puneBuyer = await newCustomer('Pune Mart', { taxId: gstin('27AAPFU0939F1Z'), street: '9 FC Road', city: 'Pune', postalCode: '411004', state: 'Maharashtra' });
    const saree = (quantity: number) => ({ description: 'Silk saree', quantity, unitPrice: 10000, gstRate: 5, hsnCode: '500710' });
    const invoice = ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: puneBuyer.id, invoiceDate: today, items: [saree(2)] }));

    // A draft from the invoice: dispatched under the shop's GSTIN, from its registration's city and PIN code.
    const draft = ok<EwayBill>(await api.post('/api/v1/eway-bills/from-invoice').send({ invoiceId: invoice.id, vehicleNumber: 'ka 01 ab-1234', distanceKm: 840 }));
    expect(draft).toMatchObject({ status: 'DRAFT', fromGstin: ownGstin, fromPlace: 'Bengaluru', fromPincode: '560001', toPincode: '411004', toStateCode: '27' });
    const listed = ok<EwayBill[]>(await api.get('/api/v1/eway-bills'));
    expect(listed.find((b) => b.id === draft.id)?.portal).toEqual({ enabled: true, gstin: ownGstin, provider: 'MOCK', testOnly: true, abilities: ['generate', 'cancel', 'vehicle', 'extend', 'transporter'] });

    // Generated on the portal: its number, validity and the provider.
    const generated = ok<EwayBill>(await api.post(`/api/v1/eway-bills/${draft.id}/portal/generate`));
    expect(generated).toMatchObject({ status: 'GENERATED', provider: 'MOCK', vehicleNumber: 'KA01AB1234' });
    expect(generated.ewayBillNumber).toMatch(/^1\d{11}$/);
    expect(new Date(generated.validUpto!).getTime()).toBeGreaterThan(Date.now() + 4 * 24 * 60 * 60 * 1000);
    expect((await api.post(`/api/v1/eway-bills/${draft.id}/portal/generate`)).status).toBe(400);

    // A second bill for the same invoice is refused.
    const twin = ok<EwayBill>(await api.post('/api/v1/eway-bills/from-invoice').send({ invoiceId: invoice.id, vehicleNumber: 'KA01AB1234', distanceKm: 840 }));
    const duplicate = await api.post(`/api/v1/eway-bills/${twin.id}/portal/generate`);
    expect(duplicate.status).toBe(409);
    expect(messageOf(duplicate)).toContain(generated.ewayBillNumber);

    // While it is live: no local cancel, and its invoice cannot be voided.
    const local = await api.post(`/api/v1/eway-bills/${draft.id}/cancel`).send({ reason: 'Wrong vehicle' });
    expect(local.status).toBe(400);
    expect(messageOf(local)).toContain('cancel it there');
    expect((await api.post(`/api/v1/invoices/${invoice.id}/void`).send({ reason: 'Raised by mistake' })).status).toBe(400);

    // The vehicle changes on the portal (Part B).
    const badVehicle = await api.patch(`/api/v1/eway-bills/${draft.id}/portal/vehicle`).send({ vehicleNumber: 'KA 1234', fromPlace: 'Hubballi', fromStateCode: '29', reason: 'BREAKDOWN', remark: 'Engine trouble' });
    expect(badVehicle.status).toBe(400);
    const moved = ok<EwayBill>(
      await api.patch(`/api/v1/eway-bills/${draft.id}/portal/vehicle`).send({ vehicleNumber: 'ka-05-mn-4321', fromPlace: 'Hubballi', fromStateCode: '29', reason: 'BREAKDOWN', remark: 'Engine trouble' }),
    );
    expect(moved.vehicleNumber).toBe('KA05MN4321');

    // Cancelled on the portal; then the invoice can be voided.
    expect((await api.post(`/api/v1/eway-bills/${draft.id}/portal/cancel`).send({ reason: 'WRONG', remark: 'x' })).status).toBe(400);
    const cancelled = ok<EwayBill>(await api.post(`/api/v1/eway-bills/${draft.id}/portal/cancel`).send({ reason: 'DATA_ENTRY_MISTAKE', remark: 'Wrong consignee' }));
    expect(cancelled).toMatchObject({ status: 'CANCELLED', cancelReason: 'Data entry mistake: Wrong consignee' });
    expect((await api.post(`/api/v1/eway-bills/${draft.id}/portal/cancel`).send({ reason: 'OTHERS', remark: 'again' })).status).toBe(400);
    const calls = ok<{ operation: string; success: boolean }[]>(await api.get('/api/v1/accounting/gst-portal/requests'));
    expect(calls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ operation: 'GENERATE_EWB', success: true }),
        expect.objectContaining({ operation: 'UPDATE_EWB_VEHICLE', success: true }),
        expect.objectContaining({ operation: 'CANCEL_EWB', success: true }),
      ]),
    );
    ok(await api.post(`/api/v1/eway-bills/${twin.id}/cancel`).send({ reason: 'Not needed' }));
    ok(await api.post(`/api/v1/invoices/${invoice.id}/void`).send({ reason: 'Raised by mistake' }));

    // A draft the portal would refuse says what it lacks; one dispatched from another GSTIN is refused.
    const noPin = await newCustomer('Kolar Stores', { taxId: gstin('29AABCT1332L1Z'), street: '4 Market Road', city: 'Kolar', state: 'Karnataka' });
    const second = ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: noPin.id, invoiceDate: today, items: [saree(1)] }));
    const incomplete = ok<EwayBill>(await api.post('/api/v1/eway-bills/from-invoice').send({ invoiceId: second.id, vehicleNumber: 'KA01AB1234', distanceKm: 70 }));
    const refused = await api.post(`/api/v1/eway-bills/${incomplete.id}/portal/generate`);
    expect(refused.status).toBe(400);
    expect(messageOf(refused)).toContain("The consignee's PIN code is missing or not valid.");
    ok(await api.patch(`/api/v1/eway-bills/${incomplete.id}`).send({ toPincode: '563101', fromGstin: gstin('29AABCT1332L1Z') }));
    const otherGstin = await api.post(`/api/v1/eway-bills/${incomplete.id}/portal/generate`);
    expect(otherGstin.status).toBe(400);
    expect(messageOf(otherGstin)).toContain(`not the shop's ${ownGstin}`);
    ok(await api.patch(`/api/v1/eway-bills/${incomplete.id}`).send({ fromGstin: ownGstin }));
    expect(ok<EwayBill>(await api.post(`/api/v1/eway-bills/${incomplete.id}/portal/generate`))).toMatchObject({ status: 'GENERATED', provider: 'MOCK' });

    // Switched off: the portal is not used, and a number generated on ewaybillgst.gov.in is recorded by hand.
    ok(await api.patch(`${portal}/ewaybills`).send({ enabled: false }));
    const third = ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: puneBuyer.id, invoiceDate: today, items: [saree(1)] }));
    const manual = ok<EwayBill>(await api.post('/api/v1/eway-bills/from-invoice').send({ invoiceId: third.id, vehicleNumber: 'KA01AB1234', distanceKm: 840 }));
    expect(ok<EwayBill>(await api.get(`/api/v1/eway-bills/${manual.id}`)).portal).toMatchObject({ enabled: false, gstin: ownGstin });
    const off = await api.post(`/api/v1/eway-bills/${manual.id}/portal/generate`);
    expect(off.status).toBe(400);
    expect(messageOf(off)).toContain('record the number from ewaybillgst.gov.in');
    const typedNumber = `33${String(Date.now()).slice(-10)}`;
    const recorded = ok<EwayBill>(await api.post(`/api/v1/eway-bills/${manual.id}/generate`).send({ ewayBillNumber: typedNumber }));
    expect(recorded).toMatchObject({ status: 'GENERATED', ewayBillNumber: typedNumber, provider: null });
    expect((await api.patch(`/api/v1/eway-bills/${manual.id}/portal/vehicle`).send({ vehicleNumber: 'KA05MN4321', fromPlace: 'Hubballi', fromStateCode: '29', reason: 'OTHERS', remark: 'x' })).status).toBe(400);
    expect(ok<EwayBill>(await api.post(`/api/v1/eway-bills/${manual.id}/cancel`).send({ reason: 'Not needed' }))).toMatchObject({ status: 'CANCELLED' });
  });

  it('extends validity within 8 hours of expiry and hands the bill to another transporter (4.5c)', async () => {
    if (!E2E_DB_ENABLED) return;
    const ctx = await seedWorkflowMasterData(app);
    const api = authed(app, ctx.token);
    await activateBooks(app, ctx);
    const ownGstin = gstin('29AAACW1234K1Z');
    const registration = ok<{ id: string }>(
      await api.post('/api/v1/accounting/tax/registrations').send({ gstin: ownGstin, legalName: 'Welsolved Retail Pvt Ltd', address: '12 MG Road', location: 'Bengaluru', pincode: '560001' }),
    );
    ok(await api.patch(`/api/v1/accounting/tax/shops/${ctx.shopId}/registration`).send({ gstRegistrationId: registration.id }));
    const portal = `/api/v1/accounting/gst-portal/registrations/${registration.id}`;
    ok(await api.put(`${portal}/credentials`).send({ provider: 'MOCK', username: 'welsolved_api', password: `mock-${randomBytes(6).toString('hex')}` }));
    ok(await api.patch(`${portal}/ewaybills`).send({ enabled: true }));
    const buyer = await asSystem(() =>
      prisma.customer.create({ data: { shopId: ctx.shopId, customerCode: uniqueCode('C'), customerName: `Pune Mart ${uniqueCode('')}`, taxId: gstin('27AAPFU0939F1Z'), street: '9 FC Road', city: 'Pune', postalCode: '411004', state: 'Maharashtra' } }),
    );
    const invoice = ok<Invoice>(await api.post('/api/v1/invoices').send({ shopId: ctx.shopId, customerId: buyer.id, invoiceDate: todayDateString(), items: [{ description: 'Silk saree', quantity: 1, unitPrice: 10000, gstRate: 5, hsnCode: '500710' }] }));
    const draft = ok<EwayBill>(await api.post('/api/v1/eway-bills/from-invoice').send({ invoiceId: invoice.id, vehicleNumber: 'KA01AB1234', distanceKm: 840 }));
    const bill = ok<EwayBill>(await api.post(`/api/v1/eway-bills/${draft.id}/portal/generate`));
    const extend = `/api/v1/eway-bills/${bill.id}/portal/extend`;
    const extension = { remainingDistance: 300, fromPlace: 'Hubballi', fromStateCode: '29', fromPincode: '580020', reason: 'TRANSHIPMENT', remark: 'Moved to a new truck', consignmentStatus: 'IN_MOVEMENT', vehicleNumber: 'ka 25 ab 9999' };

    // Days before it expires: too early.
    const early = await api.post(extend).send(extension);
    expect(early.status).toBe(400);
    expect(messageOf(early)).toContain('from 8 hours before to 8 hours after it expires');

    // Two hours from expiry (moved on the mock portal and here): extended for the distance still to go.
    const soon = new Date(Date.now() + 2 * 60 * 60 * 1000);
    (app.get(MockGstPortalProvider) as unknown as { ewayBills: Map<string, { validUpto: Date | null }> }).ewayBills.get(bill.ewayBillNumber)!.validUpto = soon;
    await asSystem(() => prisma.ewayBill.update({ where: { id: bill.id }, data: { validUpto: soon } }));
    const inTransit = await api.post(extend).send({ ...extension, consignmentStatus: 'IN_TRANSIT', vehicleNumber: undefined });
    expect(inTransit.status).toBe(400);
    expect(messageOf(inTransit)).toContain('transit type');
    const extended = ok<EwayBill>(await api.post(extend).send(extension));
    expect(extended.vehicleNumber).toBe('KA25AB9999');
    expect(new Date(extended.validUpto!).getTime()).toBeGreaterThan(soon.getTime() + 24 * 60 * 60 * 1000);

    // Handed to another transporter.
    const transporter = gstin('29AABCT1332L1Z');
    expect((await api.patch(`/api/v1/eway-bills/${bill.id}/portal/transporter`).send({ transporterId: 'ABC' })).status).toBe(400);
    const handed = ok<EwayBill>(await api.patch(`/api/v1/eway-bills/${bill.id}/portal/transporter`).send({ transporterId: transporter.toLowerCase(), transporterName: 'Speedy Logistics' }));
    expect(handed).toMatchObject({ transporterId: transporter, transporterGstin: transporter, transporterName: 'Speedy Logistics' });
    const calls = ok<{ operation: string; success: boolean }[]>(await api.get('/api/v1/accounting/gst-portal/requests'));
    expect(calls).toEqual(expect.arrayContaining([expect.objectContaining({ operation: 'EXTEND_EWB', success: true }), expect.objectContaining({ operation: 'UPDATE_EWB_TRANSPORTER', success: true })]));
  });
});
