import { Prisma } from '@prisma/client';
import { gstinCheckChar } from '../../../common/utils/gstin';
import { buildEinvoicePayload, type EinvoiceLine, type EinvoiceSource, portalDate } from './einvoice-payload';

const D = (n: number) => new Prisma.Decimal(n);
const gstin = (first14: string) => `${first14}${gstinCheckChar(first14)}`;
const SELLER = gstin('29AAACW1234K1Z');
const BUYER_KA = gstin('29AABCT1332L1Z');
const BUYER_MH = gstin('27AAPFU0939F1Z');

const line = (over: Partial<EinvoiceLine> = {}): EinvoiceLine => ({
  hsn: '6109',
  description: 'Cotton T-shirt',
  quantity: D(10),
  uom: 'PCS',
  rate: D(5),
  taxable: D(1000),
  cgst: D(25),
  sgst: D(25),
  igst: D(0),
  cess: D(0),
  discount: D(100),
  ...over,
});

const source = (over: Partial<EinvoiceSource> = {}): EinvoiceSource => ({
  documentType: 'INVOICE',
  number: 'INV-0001',
  date: new Date('2026-11-05T00:00:00.000Z'),
  seller: { gstin: SELLER, legalName: 'Welsolved Retail Pvt Ltd', tradeName: 'Welsolved', address: '12 MG Road', location: 'Bengaluru', pincode: '560001' },
  buyer: { gstin: BUYER_KA, name: 'Acme Traders', street: '4 Residency Road', city: 'Bengaluru', pincode: '560025', placeOfSupply: '29' },
  lines: [line()],
  total: D(1050),
  ...over,
});

describe('buildEinvoicePayload', () => {
  it('maps an intra-state invoice to the NIC schema', () => {
    const { payload, problems } = buildEinvoicePayload(source());
    expect(problems).toEqual([]);
    expect(payload).toMatchObject({
      Version: '1.1',
      TranDtls: { TaxSch: 'GST', SupTyp: 'B2B', RegRev: 'N', IgstOnIntra: 'N' },
      DocDtls: { Typ: 'INV', No: 'INV-0001', Dt: '05/11/2026' },
      SellerDtls: { Gstin: SELLER, LglNm: 'Welsolved Retail Pvt Ltd', TrdNm: 'Welsolved', Addr1: '12 MG Road', Loc: 'Bengaluru', Pin: 560001, Stcd: '29' },
      BuyerDtls: { Gstin: BUYER_KA, LglNm: 'Acme Traders', Addr1: '4 Residency Road', Loc: 'Bengaluru', Pin: 560025, Stcd: '29', Pos: '29' },
      ValDtls: { AssVal: 1000, CgstVal: 25, SgstVal: 25, IgstVal: 0, CesVal: 0, Discount: 0, RndOffAmt: 0, TotInvVal: 1050 },
    });
    expect(payload!.ItemList).toEqual([
      {
        SlNo: '1',
        PrdDesc: 'Cotton T-shirt',
        IsServc: 'N',
        HsnCd: '6109',
        Qty: 10,
        Unit: 'PCS',
        UnitPrice: 110,
        TotAmt: 1100,
        Discount: 100,
        AssAmt: 1000,
        GstRt: 5,
        IgstAmt: 0,
        CgstAmt: 25,
        SgstAmt: 25,
        CesRt: 0,
        CesAmt: 0,
        CesNonAdvlAmt: 0,
        TotItemVal: 1050,
      },
    ]);
    expect(payload!.RefDtls).toBeUndefined();
  });

  it('takes the place of supply from the buyer when the document has none, and IGST inter-state', () => {
    const { payload } = buildEinvoicePayload(
      source({
        buyer: { gstin: BUYER_MH, name: 'Pune Mart', street: '9 FC Road', city: 'Pune', pincode: '411004', placeOfSupply: null },
        lines: [line({ cgst: D(0), sgst: D(0), igst: D(50) })],
      }),
    );
    expect(payload!.BuyerDtls).toMatchObject({ Stcd: '27', Pos: '27' });
    expect(payload!.ValDtls).toMatchObject({ IgstVal: 50, CgstVal: 0, SgstVal: 0, TotInvVal: 1050 });
  });

  it('carries the rounding between the lines and the total, and refuses more than a rupee', () => {
    expect(buildEinvoicePayload(source({ total: D(1050.4) })).payload!.ValDtls).toMatchObject({ RndOffAmt: 0.4, TotInvVal: 1050.4 });
    expect(buildEinvoicePayload(source({ total: D(1052) })).problems).toEqual(["The document's total 1052.00 differs from its lines' 1050.00 by more than a rupee."]);
  });

  it('marks services, works the unit price out from the line, and maps units', () => {
    const { payload } = buildEinvoicePayload(
      source({
        lines: [line({ hsn: '998314', description: 'Support', quantity: D(2), uom: 'HRS', discount: null, taxable: D(1000) }), line({ hsn: '1006', uom: 'kg', quantity: D(0) })],
        total: D(2100),
      }),
    );
    expect(payload!.ItemList[0]).toMatchObject({ IsServc: 'Y', Unit: 'OTH', UnitPrice: 500, TotAmt: 1000, Discount: 0, Qty: 2 });
    expect(payload!.ItemList[1]).toMatchObject({ IsServc: 'N', Unit: 'KGS', Qty: 1, SlNo: '2' });
  });

  it('reports cess at its rate apart from cess per unit', () => {
    const { payload } = buildEinvoicePayload(source({ lines: [line({ rate: D(28), cgst: D(140), sgst: D(140), cess: D(170), cessRate: D(12) })], total: D(1450) }));
    expect(payload!.ItemList[0]).toMatchObject({ GstRt: 28, CesRt: 12, CesAmt: 120, CesNonAdvlAmt: 50, TotItemVal: 1450 });
    expect(payload!.ValDtls).toMatchObject({ CesVal: 170, TotInvVal: 1450 });
  });

  it('names the invoice a note is against', () => {
    const { payload } = buildEinvoicePayload(source({ documentType: 'CREDIT_NOTE', number: 'CN-0003', preceding: { number: 'INV-0001', date: new Date('2026-10-30T00:00:00.000Z') } }));
    expect(payload!.DocDtls.Typ).toBe('CRN');
    expect(payload!.RefDtls).toEqual({ PrecDocDtls: [{ InvNo: 'INV-0001', InvDt: '30/10/2026' }] });
    expect(buildEinvoicePayload(source({ documentType: 'DEBIT_NOTE' })).payload!.DocDtls.Typ).toBe('DBN');
  });

  it('lists everything an e-invoice still needs', () => {
    const { payload, problems } = buildEinvoicePayload(
      source({
        seller: { gstin: SELLER, legalName: ' ', tradeName: null, address: null, location: null, pincode: '012345' },
        buyer: { gstin: 'NOTAGSTIN', name: 'Walk-in', street: null, city: ' ', pincode: null, placeOfSupply: null },
        lines: [line({ hsn: null }), line({ hsn: null })],
      }),
    );
    expect(payload).toBeNull();
    expect(problems).toEqual([
      "The GST registration has no legal name (the seller's on the e-invoice).",
      'The GST registration has no address.',
      'The GST registration has no city.',
      'The GST registration has no valid PIN code.',
      'Walk-in has no valid GSTIN; only B2B documents get an e-invoice.',
      'Walk-in has no street address.',
      'Walk-in has no city.',
      'Walk-in has no valid PIN code.',
      '2 lines have no HSN code.',
    ]);
    expect(buildEinvoicePayload(source({ lines: [] })).problems).toEqual(['The document has no lines.']);
    expect(buildEinvoicePayload(source({ number: '0001/26' })).problems).toEqual(['The document number 0001/26 is not one the portal takes (up to 16 letters, digits, "/" or "-", not starting with 0, "/" or "-").']);
    expect(buildEinvoicePayload(source({ number: 'INV/2026-27/00001' })).problems).toHaveLength(1);
  });

  it('writes dates as the portal does', () => {
    expect(portalDate(new Date('2027-01-09T00:00:00.000Z'))).toBe('09/01/2027');
  });
});
