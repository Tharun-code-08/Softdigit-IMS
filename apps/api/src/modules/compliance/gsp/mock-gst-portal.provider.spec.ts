import { Prisma } from '@prisma/client';
import { gstinCheckChar } from '../../../common/utils/gstin';
import { buildEinvoicePayload } from './einvoice-payload';
import { buildEwayBillPayload } from './eway-bill-payload';
import { GspError, type EinvoicePayload, type EwayBillPayload, type EwayExtension } from './gst-portal.provider';
import { ewayBillValidity, MockGstPortalProvider, mockGstinDetails } from './mock-gst-portal.provider';

const D = (n: number) => new Prisma.Decimal(n);
const gstin = (first14: string) => `${first14}${gstinCheckChar(first14)}`;
const SELLER = gstin('29AAACW1234K1Z');
const BUYER = gstin('27AAPFU0939F1Z');

const payload = (number = 'INV-0001'): EinvoicePayload =>
  buildEinvoicePayload({
    documentType: 'INVOICE',
    number,
    date: new Date('2026-11-05T00:00:00.000Z'),
    seller: { gstin: SELLER, legalName: 'Welsolved Retail Pvt Ltd', tradeName: null, address: '12 MG Road', location: 'Bengaluru', pincode: '560001' },
    buyer: { gstin: BUYER, name: 'Pune Mart', street: '9 FC Road', city: 'Pune', pincode: '411004', placeOfSupply: null },
    lines: [{ hsn: '610910', description: 'T-shirt', quantity: D(10), uom: 'PCS', rate: D(5), taxable: D(1000), cgst: D(0), sgst: D(0), igst: D(50), cess: D(0) }],
    total: D(1050),
  }).payload!;

const decode = (jws: string) => JSON.parse(JSON.parse(Buffer.from(jws.split('.')[1], 'base64url').toString()).data);

async function refused(promise: Promise<unknown>): Promise<GspError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof GspError) return error;
    throw error;
  }
  throw new Error('expected a GspError');
}

describe('MockGstPortalProvider', () => {
  let provider: MockGstPortalProvider;
  beforeEach(() => {
    provider = new MockGstPortalProvider();
  });

  it('signs in with a user name and a password of six or more characters', async () => {
    const session = await provider.authenticate({ gstin: SELLER, username: 'welsolved_api', password: 'secret1' });
    expect(session.gstin).toBe(SELLER);
    expect(session.token).toMatch(/^[0-9a-f]{32}$/);
    expect(session.expiresAt.getTime()).toBeGreaterThan(Date.now());
    expect((await refused(provider.authenticate({ gstin: SELLER, username: 'welsolved_api', password: 'invalid' }))).code).toBe('AUTH-1005');
    expect((await refused(provider.authenticate({ gstin: SELLER, username: ' ', password: 'secret1' }))).code).toBe('AUTH-1005');
    expect((await refused(provider.authenticate({ gstin: '29AAACW1234K1Z0', username: 'u', password: 'secret1' }))).code).toBe('AUTH-1010');
  });

  it('registers an e-invoice: the IRN is the hash of GSTIN, year, type and number, and a repeat returns it', async () => {
    const session = await provider.authenticate({ gstin: SELLER, username: 'u', password: 'secret1' });
    const first = await provider.generateIrn(session, payload());
    expect(first.irn).toMatch(/^[0-9a-f]{64}$/);
    expect(first.ackNumber).toMatch(/^1\d{14}$/);
    expect(decode(first.signedQrCode)).toMatchObject({ SellerGstin: SELLER, BuyerGstin: BUYER, DocNo: 'INV-0001', DocTyp: 'INV', DocDt: '05/11/2026', TotInvVal: 1050, ItemCnt: 1, MainHsnCode: '610910', Irn: first.irn });
    expect(decode(first.signedInvoice)).toMatchObject({ Irn: first.irn, DocDtls: { No: 'INV-0001' } });
    expect(await provider.generateIrn(session, payload())).toEqual(first);
    expect((await provider.generateIrn(session, payload('INV-0002'))).irn).not.toBe(first.irn);
  });

  it('checks what the portal checks first', async () => {
    const session = await provider.authenticate({ gstin: SELLER, username: 'u', password: 'secret1' });
    const code = async (change: (p: EinvoicePayload) => void, s = session) => {
      const p = payload();
      change(p);
      return (await refused(provider.generateIrn(s, p))).code;
    };
    expect(await code(() => undefined, { ...session, expiresAt: new Date(Date.now() - 1000) })).toBe('AUTH-1036');
    expect(await code((p) => (p.SellerDtls.Gstin = BUYER))).toBe('2258');
    expect(await code((p) => (p.BuyerDtls.Gstin = '27AAPFU0939F1Z0'))).toBe('3028');
    expect(await code((p) => (p.BuyerDtls.Gstin = SELLER))).toBe('2211');
    expect(await code((p) => (p.BuyerDtls.Pin = 41100))).toBe('2265');
    expect(await code((p) => (p.ItemList = []))).toBe('2172');
    expect(await code((p) => (p.ItemList[0].HsnCd = '610'))).toBe('2176');
    expect(await code((p) => (p.ItemList[0].HsnCd = '6109'))).toBe('2311');
    expect(await code((p) => (p.ValDtls.TotInvVal = 1100))).toBe('2189');
    const expired = await refused(provider.generateIrn({ ...session, expiresAt: new Date(0) }, payload()));
    expect(expired.retryable).toBe(true);
  });

  it('checks exports and supplies to SEZs as the portal does (slice 9.3b)', async () => {
    const session = await provider.authenticate({ gstin: SELLER, username: 'u', password: 'secret1' });
    const SEZ = gstin('27AAPFU0939F6Z');
    expect(mockGstinDetails(SEZ).registrationType).toBe('SEZ Unit');
    const build = (over: Partial<Parameters<typeof buildEinvoicePayload>[0]>) =>
      buildEinvoicePayload({
        documentType: 'INVOICE',
        number: 'EXP-0001',
        date: new Date('2026-11-05T00:00:00.000Z'),
        seller: { gstin: SELLER, legalName: 'Welsolved Retail Pvt Ltd', tradeName: null, address: '12 MG Road', location: 'Bengaluru', pincode: '560001' },
        buyer: { gstin: null, name: 'Dubai Imports LLC', street: 'Al Quoz 3', city: 'Dubai', pincode: null, placeOfSupply: '96' },
        lines: [{ hsn: '610910', description: 'T-shirt', quantity: D(10), uom: 'PCS', rate: D(5), taxable: D(1000), cgst: D(0), sgst: D(0), igst: D(0), cess: D(0) }],
        total: D(1000),
        invoiceType: 'EXPORT_UNDER_LUT',
        exportDetails: { country: 'AE', portCode: null, shippingBillNumber: null, shippingBillDate: null, currency: null },
        ...over,
      }).payload!;
    // An export to a buyer abroad, under LUT, registers.
    expect((await provider.generateIrn(session, build({}))).irn).toMatch(/^[0-9a-f]{64}$/);
    const code = async (p: EinvoicePayload) => (await refused(provider.generateIrn(session, p))).code;
    const withTax = build({ number: 'EXP-0002', invoiceType: 'EXPORT_UNDER_LUT' });
    withTax.ItemList[0].IgstAmt = 50;
    expect(await code(withTax)).toBe('MOCK-WOP');
    const named = build({ number: 'EXP-0003' });
    named.BuyerDtls.Gstin = BUYER;
    expect(await code(named)).toBe('MOCK-EXP');
    // An SEZ supply only to an SEZ unit; a B2B one never to one.
    const sezLine = [{ hsn: '610910', description: 'T-shirt', quantity: D(10), uom: 'PCS', rate: D(5), taxable: D(1000), cgst: D(0), sgst: D(0), igst: D(50), cess: D(0) }];
    const toSez = (gstinOf: string, invoiceType: 'SEZ_WITH_TAX' | 'REGULAR', number: string) =>
      build({ number, invoiceType, buyer: { gstin: gstinOf, name: 'Unit', street: '1 Road', city: 'Pune', pincode: '411004', placeOfSupply: '27' }, lines: sezLine, total: D(1050), exportDetails: null });
    expect((await provider.generateIrn(session, toSez(SEZ, 'SEZ_WITH_TAX', 'SEZ-0001'))).irn).toBeTruthy();
    expect(await code(toSez(BUYER, 'SEZ_WITH_TAX', 'SEZ-0002'))).toBe('MOCK-SEZ');
    expect(await code(toSez(SEZ, 'REGULAR', 'SEZ-0003'))).toBe('MOCK-SEZ');
  });

  it('cancels an IRN within 24 hours, once; a cancelled number cannot be registered again', async () => {
    const session = await provider.authenticate({ gstin: SELLER, username: 'u', password: 'secret1' });
    const { irn } = await provider.generateIrn(session, payload());
    const cancelled = await provider.cancelIrn(session, irn, 'DATA_ENTRY_MISTAKE', 'Wrong rate');
    expect(cancelled.irn).toBe(irn);
    expect((await refused(provider.cancelIrn(session, irn, 'OTHERS', 'again'))).code).toBe('9999');
    expect((await refused(provider.generateIrn(session, payload()))).code).toBe('2278');
    expect((await refused(provider.cancelIrn(session, 'f'.repeat(64), 'OTHERS', 'x'))).code).toBe('2283');

    const later = await provider.generateIrn(session, payload('INV-0009'));
    jest.useFakeTimers({ now: Date.now() + 25 * 60 * 60 * 1000 });
    try {
      expect((await refused(provider.cancelIrn({ ...session, expiresAt: new Date(Date.now() + 1000) }, later.irn, 'OTHERS', 'late'))).code).toBe('2270');
    } finally {
      jest.useRealTimers();
    }
  });
});

const ewayBill = (number = 'INV-0001', over: Partial<EwayBillPayload> = {}): EwayBillPayload => ({
  ...buildEwayBillPayload(
    {
      supplyType: 'OUTWARD',
      subType: 'SUPPLY',
      transactionType: 'REGULAR',
      documentType: 'TAX_INVOICE',
      documentNumber: number,
      documentDate: new Date('2026-11-05T00:00:00.000Z'),
      fromGstin: SELLER,
      fromName: 'Main Store',
      fromAddress1: '12 MG Road',
      fromAddress2: null,
      fromPlace: 'Bengaluru',
      fromPincode: '560001',
      fromStateCode: '29',
      toGstin: BUYER,
      toName: 'Pune Mart',
      toAddress1: '9 FC Road',
      toAddress2: null,
      toPlace: 'Pune',
      toPincode: '411004',
      toStateCode: '27',
      transporterId: null,
      transporterName: null,
      transportMode: 'ROAD',
      transDocNumber: null,
      transDocDate: null,
      vehicleNumber: 'KA01AB1234',
      vehicleType: 'REGULAR',
      distanceKm: 840,
      totalValue: 1050,
      cgstValue: 0,
      sgstValue: 0,
      igstValue: 50,
      cessValue: 0,
      items: [{ productName: 'T-shirt', description: null, hsnCode: '6109', quantity: 10, unit: 'PCS', taxableAmount: 1000, gstRate: 5, cgst: 0, sgst: 0, igst: 50, cess: 0 }],
    },
    new Date('2026-11-06T00:00:00.000Z'),
  ).payload!,
  ...over,
});

describe('ewayBillValidity', () => {
  it('gives a day per 200 km (20 km over-dimensional), each ending at midnight the day after, in Indian time', () => {
    // Generated 23:30 IST on 5 November (18:00 UTC): 840 km is 5 days, so valid until 23:59:59 IST on 10 November.
    const at = new Date('2026-11-05T18:00:00.000Z');
    expect(ewayBillValidity(at, 840).toISOString()).toBe('2026-11-10T18:29:59.000Z');
    // Generated 00:30 IST on 6 November (19:00 UTC on the 5th): 150 km is a day, until midnight at the end of 7 November.
    expect(ewayBillValidity(new Date('2026-11-05T19:00:00.000Z'), 150).toISOString()).toBe('2026-11-07T18:29:59.000Z');
    expect(ewayBillValidity(at, 45, true).toISOString()).toBe('2026-11-08T18:29:59.000Z');
  });
});

describe('MockGstPortalProvider e-way bills', () => {
  let provider: MockGstPortalProvider;
  beforeEach(() => {
    provider = new MockGstPortalProvider();
  });

  it('generates a 12-digit e-way bill valid from Part B, and a document already on a live bill gets that bill', async () => {
    const session = await provider.authenticate({ gstin: SELLER, username: 'u', password: 'secret1' });
    const bill = await provider.generateEwayBill(session, ewayBill());
    expect(bill.ewayBillNo).toMatch(/^1\d{11}$/);
    expect(bill.validUpto!.getTime()).toBe(ewayBillValidity(bill.ewayBillDate, 840).getTime());
    expect(await provider.generateEwayBill(session, ewayBill())).toEqual(bill);
    const partA = await provider.generateEwayBill(session, ewayBill('INV-0002', { vehicleNo: undefined, vehicleType: undefined }));
    expect(partA.validUpto).toBeNull();
    expect(partA.ewayBillNo).not.toBe(bill.ewayBillNo);
  });

  it('checks what the e-way bill system checks first', async () => {
    const session = await provider.authenticate({ gstin: SELLER, username: 'u', password: 'secret1' });
    const code = async (over: Partial<EwayBillPayload>, s = session) => (await refused(provider.generateEwayBill(s, ewayBill('INV-0009', over)))).code;
    expect(await code({}, { ...session, expiresAt: new Date(0) })).toBe('AUTH-1036');
    expect(await code({ fromGstin: BUYER })).toBe('240');
    expect(await code({ toGstin: '27AAPFU0939F1Z0' })).toBe('211');
    expect(await provider.generateEwayBill(session, ewayBill('INV-0010', { toGstin: 'URP' }))).toMatchObject({ ewayBillNo: expect.any(String) });
    expect(await code({ toPincode: 41100 })).toBe('614');
    expect(await code({ toStateCode: 40 })).toBe('617');
    expect(await code({ itemList: [] })).toBe('600');
    expect(await code({ transDistance: 4001 })).toBe('702');
    expect(await code({ vehicleNo: 'KA1234' })).toBe('405');
    expect(await code({ totInvValue: 1100 })).toBe('621');
  });

  it('cancels within 24 hours, once; a cancelled document can get a new bill', async () => {
    const session = await provider.authenticate({ gstin: SELLER, username: 'u', password: 'secret1' });
    const bill = await provider.generateEwayBill(session, ewayBill());
    expect((await provider.cancelEwayBill(session, bill.ewayBillNo, 'DATA_ENTRY_MISTAKE', 'Wrong vehicle')).ewayBillNo).toBe(bill.ewayBillNo);
    expect((await refused(provider.cancelEwayBill(session, bill.ewayBillNo, 'OTHERS', 'again'))).code).toBe('312');
    const again = await provider.generateEwayBill(session, ewayBill());
    expect(again.ewayBillNo).not.toBe(bill.ewayBillNo);

    jest.useFakeTimers({ now: Date.now() + 25 * 60 * 60 * 1000 });
    try {
      expect((await refused(provider.cancelEwayBill({ ...session, expiresAt: new Date(Date.now() + 1000) }, again.ewayBillNo, 'OTHERS', 'late'))).code).toBe('315');
    } finally {
      jest.useRealTimers();
    }
  });

  it('changes the vehicle of a live bill; the first Part B starts its validity', async () => {
    const session = await provider.authenticate({ gstin: SELLER, username: 'u', password: 'secret1' });
    const partA = await provider.generateEwayBill(session, ewayBill('INV-0002', { vehicleNo: undefined, vehicleType: undefined }));
    const first = await provider.updateEwayBillVehicle(session, partA.ewayBillNo, { vehicleNo: 'KA01AB1234', fromPlace: 'Bengaluru', fromState: 29, reasonCode: '4', reasonRem: 'First time', transMode: '1' });
    expect(first.validUpto!.getTime()).toBe(ewayBillValidity(first.updatedAt, 840).getTime());
    const changed = await provider.updateEwayBillVehicle(session, partA.ewayBillNo, { vehicleNo: 'KA05MN4321', fromPlace: 'Hubballi', fromState: 29, reasonCode: '1', reasonRem: 'Breakdown', transMode: '1' });
    expect(changed.validUpto).toEqual(first.validUpto);
    const bad = (u: Partial<Parameters<MockGstPortalProvider['updateEwayBillVehicle']>[2]>) =>
      refused(provider.updateEwayBillVehicle(session, partA.ewayBillNo, { vehicleNo: 'KA05MN4321', fromPlace: 'Hubballi', fromState: 29, reasonCode: '1', reasonRem: 'x', transMode: '1', ...u }));
    expect((await bad({ vehicleNo: 'XX' })).code).toBe('405');
    expect((await bad({ transMode: '2', vehicleNo: undefined })).code).toBe('406');
    expect((await bad({ fromState: 0 })).code).toBe('617');
    expect((await refused(provider.updateEwayBillVehicle(session, '199999999999', { vehicleNo: 'KA05MN4321', fromPlace: 'Hubballi', fromState: 29, reasonCode: '1', reasonRem: 'x', transMode: '1' }))).code).toBe('312');
  });
});

describe('MockGstPortalProvider GSTIN lookups', () => {
  it('knows every valid GSTIN: names from the GSTIN, constitution from the PAN, entity 9 cancelled, 8 suspended, 7 composition', async () => {
    const provider = new MockGstPortalProvider();
    const session = await provider.authenticate({ gstin: SELLER, username: 'u', password: 'secret1' });
    const buyer = await provider.lookupGstin(session, BUYER);
    expect(buyer).toEqual(mockGstinDetails(BUYER));
    expect(buyer).toMatchObject({ gstin: BUYER, status: 'ACTIVE', registrationType: 'Regular', constitution: 'Partnership', stateCode: '27', city: 'Mumbai', pincode: '400001', cancelledOn: null });
    expect(buyer.legalName).toMatch(/ & Co$/);
    expect(buyer.legalName.startsWith(buyer.tradeName!)).toBe(true);
    expect(mockGstinDetails(SELLER)).toMatchObject({ constitution: 'Private Limited Company', city: 'Bengaluru' });
    const cancelled = mockGstinDetails(gstin('27AAPFU0939F9Z'));
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.cancelledOn!.getTime()).toBeGreaterThan(cancelled.registeredOn!.getTime());
    expect(mockGstinDetails(gstin('27AAPFU0939F8Z')).status).toBe('SUSPENDED');
    expect(mockGstinDetails(gstin('27AAPFU0939F7Z')).registrationType).toBe('Composition');
    expect((await refused(provider.lookupGstin(session, 'NOTAGSTIN'))).code).toBe('3028');
  });

  it('refuses an e-invoice to a cancelled buyer and an e-way bill to a cancelled consignee', async () => {
    const provider = new MockGstPortalProvider();
    const session = await provider.authenticate({ gstin: SELLER, username: 'u', password: 'secret1' });
    const cancelled = gstin('27AAPFU0939F9Z');
    const p = payload();
    p.BuyerDtls.Gstin = cancelled;
    expect((await refused(provider.generateIrn(session, p))).code).toBe('3029');
    expect((await refused(provider.generateEwayBill(session, ewayBill('INV-0001', { toGstin: cancelled })))).code).toBe('205');
  });
});

describe('MockGstPortalProvider e-way bill extension and transporter', () => {
  const HOUR = 60 * 60 * 1000;
  const extension = { vehicleNo: 'KA25AB9999', fromPlace: 'Hubballi', fromState: 29, fromPincode: 580020, remainingDistance: 300, transMode: '1' as const, extnRsnCode: '4', extnRemarks: 'Transhipment', consignmentStatus: 'M' as const };

  it('extends from 8 hours before to 8 hours after expiry, for the distance still to go', async () => {
    const provider = new MockGstPortalProvider();
    const session = await provider.authenticate({ gstin: SELLER, username: 'u', password: 'secret1' });
    const bill = await provider.generateEwayBill(session, ewayBill());
    expect((await refused(provider.extendEwayBill(session, bill.ewayBillNo, extension))).code).toBe('367');
    const partA = await provider.generateEwayBill(session, ewayBill('INV-0002', { vehicleNo: undefined, vehicleType: undefined }));
    expect((await refused(provider.extendEwayBill(session, partA.ewayBillNo, extension))).code).toBe('371');

    jest.useFakeTimers({ now: bill.validUpto!.getTime() - 2 * HOUR });
    try {
      const live = { ...session, expiresAt: new Date(Date.now() + 60_000) };
      const bad = async (over: Record<string, unknown>) => (await refused(provider.extendEwayBill(live, bill.ewayBillNo, { ...extension, ...over } as EwayExtension))).code;
      expect(await bad({ remainingDistance: 0 })).toBe('702');
      expect(await bad({ fromPincode: 58002 })).toBe('614');
      expect(await bad({ extnRsnCode: '3' })).toBe('368');
      expect(await bad({ consignmentStatus: 'T', transMode: '5', vehicleNo: undefined })).toBe('369');
      expect(await bad({ vehicleNo: 'KA1234' })).toBe('369');
      const extended = await provider.extendEwayBill(live, bill.ewayBillNo, extension);
      expect(extended.validUpto.getTime()).toBe(ewayBillValidity(extended.updatedAt, 300).getTime());
      // The new expiry is days away: no second extension yet.
      expect((await refused(provider.extendEwayBill(live, bill.ewayBillNo, extension))).code).toBe('367');
    } finally {
      jest.useRealTimers();
    }

    jest.useFakeTimers({ now: bill.validUpto!.getTime() + 9 * HOUR });
    try {
      const late = { ...session, expiresAt: new Date(Date.now() + 60_000) };
      const other = await provider.generateEwayBill(late, ewayBill('INV-0003'));
      jest.setSystemTime(other.validUpto!.getTime() + 9 * HOUR);
      expect((await refused(provider.extendEwayBill({ ...late, expiresAt: new Date(Date.now() + 60_000) }, other.ewayBillNo, extension))).code).toBe('367');
    } finally {
      jest.useRealTimers();
    }
  });

  it('hands a live bill to a transporter by GSTIN or transporter ID', async () => {
    const provider = new MockGstPortalProvider();
    const session = await provider.authenticate({ gstin: SELLER, username: 'u', password: 'secret1' });
    const bill = await provider.generateEwayBill(session, ewayBill());
    const transin = `88AABCT1332L1Z${gstinCheckChar('88AABCT1332L1Z')}`;
    expect((await provider.updateEwayBillTransporter(session, bill.ewayBillNo, BUYER)).transporterId).toBe(BUYER);
    expect((await provider.updateEwayBillTransporter(session, bill.ewayBillNo, transin)).transporterId).toBe(transin);
    expect((await refused(provider.updateEwayBillTransporter(session, bill.ewayBillNo, 'ABC'))).code).toBe('376');
    await provider.cancelEwayBill(session, bill.ewayBillNo, 'OTHERS', 'x');
    expect((await refused(provider.updateEwayBillTransporter(session, bill.ewayBillNo, BUYER))).code).toBe('312');
  });
});
