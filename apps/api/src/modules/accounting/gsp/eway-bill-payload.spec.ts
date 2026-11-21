import { gstinCheckChar } from '../../../common/utils/gstin';
import { buildEwayBillPayload, type EwayBillSource, normaliseVehicleNumber } from './eway-bill-payload';

const gstin = (first14: string) => `${first14}${gstinCheckChar(first14)}`;
const FROM = gstin('29AAACW1234K1Z');
const TO = gstin('27AAPFU0939F1Z');

const bill = (over: Partial<EwayBillSource> = {}): EwayBillSource => ({
  supplyType: 'OUTWARD',
  subType: 'SUPPLY',
  transactionType: 'REGULAR',
  documentType: 'TAX_INVOICE',
  documentNumber: 'INV-0001',
  documentDate: new Date('2026-11-05T00:00:00.000Z'),
  fromGstin: FROM,
  fromName: 'Main Store',
  fromAddress1: '12 MG Road',
  fromAddress2: null,
  fromPlace: 'Bengaluru',
  fromPincode: '560001',
  fromStateCode: '29',
  toGstin: TO,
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
  vehicleNumber: 'ka 01 ab-1234',
  vehicleType: 'REGULAR',
  distanceKm: 840,
  totalValue: 21000,
  cgstValue: 0,
  sgstValue: 0,
  igstValue: 1000,
  cessValue: 0,
  items: [{ productName: 'Silk saree', description: null, hsnCode: '5007', quantity: 2, unit: 'PCS', taxableAmount: 20000, gstRate: 5, cgst: 0, sgst: 0, igst: 1000, cess: 0 }],
  ...over,
});
const NOW = new Date('2026-11-06T00:00:00.000Z');

describe('buildEwayBillPayload', () => {
  it('takes a document dated today in India just after midnight, and refuses one dated tomorrow', () => {
    // 00:20 IST on 16 November is still 15 November in UTC.
    const justAfterMidnight = new Date('2026-11-15T18:50:00.000Z');
    expect(buildEwayBillPayload(bill({ documentDate: new Date('2026-11-16T00:00:00.000Z') }), justAfterMidnight).problems).toEqual([]);
    expect(buildEwayBillPayload(bill({ documentDate: new Date('2026-11-17T00:00:00.000Z') }), justAfterMidnight).problems).toEqual(['The document date is in the future.']);
  });

  it("maps a bill to the e-way bill system's JSON", () => {
    const { payload, problems } = buildEwayBillPayload(bill(), NOW);
    expect(problems).toEqual([]);
    expect(payload).toEqual({
      supplyType: 'O',
      subSupplyType: '1',
      docType: 'INV',
      docNo: 'INV-0001',
      docDate: '05/11/2026',
      fromGstin: FROM,
      fromTrdName: 'Main Store',
      fromAddr1: '12 MG Road',
      fromPlace: 'Bengaluru',
      fromPincode: 560001,
      fromStateCode: 29,
      actFromStateCode: 29,
      toGstin: TO,
      toTrdName: 'Pune Mart',
      toAddr1: '9 FC Road',
      toPlace: 'Pune',
      toPincode: 411004,
      toStateCode: 27,
      actToStateCode: 27,
      transactionType: 1,
      totalValue: 20000,
      cgstValue: 0,
      sgstValue: 0,
      igstValue: 1000,
      cessValue: 0,
      cessNonAdvolValue: 0,
      otherValue: 0,
      totInvValue: 21000,
      transMode: '1',
      transDistance: 840,
      vehicleNo: 'KA01AB1234',
      vehicleType: 'R',
      itemList: [{ itemNo: 1, productName: 'Silk saree', hsnCode: 5007, quantity: 2, qtyUnit: 'PCS', taxableAmount: 20000, sgstRate: 0, cgstRate: 0, igstRate: 5, cessRate: 0, cessNonadvol: 0 }],
    });
  });

  it('splits in-state rates, works the cess rate out, sends an unregistered consignee as URP, and keeps rounding as other value', () => {
    const { payload } = buildEwayBillPayload(
      bill({
        toGstin: null,
        toStateCode: '29',
        cgstValue: 1400,
        sgstValue: 1400,
        igstValue: 0,
        cessValue: 1200,
        totalValue: 14000.4,
        items: [{ productName: 'Car', description: 'Hatchback', hsnCode: '870321', quantity: 1, unit: 'NOS', taxableAmount: 10000, gstRate: 28, cgst: 1400, sgst: 1400, igst: 0, cess: 1200 }],
      }),
      NOW,
    );
    expect(payload).toMatchObject({ toGstin: 'URP', cgstValue: 1400, sgstValue: 1400, cessValue: 1200, otherValue: 0.4, totInvValue: 14000.4 });
    expect(payload!.itemList[0]).toMatchObject({ productDesc: 'Hatchback', hsnCode: 870321, qtyUnit: 'NOS', cgstRate: 14, sgstRate: 14, igstRate: 0, cessRate: 12 });
  });

  it('takes a transport document instead of a vehicle by rail, air or ship', () => {
    const rail = buildEwayBillPayload(bill({ transportMode: 'RAIL', vehicleNumber: null, transDocNumber: 'RR-123', transDocDate: new Date('2026-11-05T00:00:00.000Z') }), NOW).payload!;
    expect(rail).toMatchObject({ transMode: '2', transDocNo: 'RR-123', transDocDate: '05/11/2026' });
    expect(rail.vehicleNo).toBeUndefined();
    expect(buildEwayBillPayload(bill({ transportMode: 'AIR', vehicleNumber: null }), NOW).problems).toEqual(['A transport document number and date are needed by rail, air or ship.']);
  });

  it('lists everything the bill lacks', () => {
    const { payload, problems } = buildEwayBillPayload(
      bill({
        documentNumber: 'INVOICE/2026-27/000001',
        documentDate: new Date('2026-12-01T00:00:00.000Z'),
        fromGstin: null,
        fromPlace: null,
        fromPincode: '56001',
        toAddress1: ' ',
        toStateCode: null,
        transactionType: 'AMENDMENT',
        vehicleNumber: 'KA 1234',
        distanceKm: 4500,
        items: [{ productName: 'Saree', description: null, hsnCode: '', quantity: 0, unit: 'PCS', taxableAmount: 0, gstRate: 5, cgst: 0, sgst: 0, igst: 0, cess: 0 }],
      }),
      NOW,
    );
    expect(payload).toBeNull();
    expect(problems).toEqual([
      'The document number INVOICE/2026-27/000001 is not one the portal takes (up to 16 letters, digits, "/" or "-").',
      'The document date is in the future.',
      "The consignor's GSTIN is missing or not valid.",
      "The consignor's place is missing.",
      "The consignor's PIN code is missing or not valid.",
      "The consignee's address is missing.",
      "The consignee's state is missing.",
      'The transaction type AMENDMENT is not one the portal takes.',
      '1 item has no valid HSN code.',
      '1 item has no quantity.',
      'The taxable value must be more than nothing.',
      'The distance must be 1 to 4,000 km.',
      'The vehicle number KA1234 is not valid (like KA01AB1234).',
    ]);
    expect(buildEwayBillPayload(bill({ vehicleNumber: null }), NOW).problems).toEqual(['A vehicle number is needed by road.']);
  });

  it('writes vehicle numbers as the portal takes them', () => {
    expect(normaliseVehicleNumber(' mh-12 de 1433 ')).toBe('MH12DE1433');
    expect(normaliseVehicleNumber(null)).toBe('');
  });

  it('bills an export to the buyer abroad and delivers it to the port, with no rates on an item under LUT (slice 9.3b)', () => {
    const exportBill = bill({
      subType: 'EXPORT',
      transactionType: 'BILL_TO_SHIP_TO',
      toGstin: null,
      toName: 'Dubai Imports LLC',
      toAddress1: 'Chennai Port, Rajaji Salai',
      toPlace: 'Chennai',
      toPincode: '600001',
      toStateCode: '99',
      actualToStateCode: '33',
      totalValue: 20000,
      igstValue: 0,
      items: [{ productName: 'Silk saree', description: null, hsnCode: '5007', quantity: 2, unit: 'PCS', taxableAmount: 20000, gstRate: 5, cgst: 0, sgst: 0, igst: 0, cess: 0 }],
    });
    const { payload, problems } = buildEwayBillPayload(exportBill, NOW);
    expect(problems).toEqual([]);
    expect(payload).toMatchObject({ subSupplyType: '3', transactionType: 2, toGstin: 'URP', toStateCode: 99, actToStateCode: 33, toPlace: 'Chennai', toPincode: 600001, igstValue: 0, totInvValue: 20000 });
    expect(payload!.itemList[0]).toMatchObject({ igstRate: 0, cgstRate: 0, sgstRate: 0, taxableAmount: 20000 });
    expect(buildEwayBillPayload(bill({ ...exportBill, actualToStateCode: null }), NOW).problems).toEqual([
      'An export to another country is delivered to the port of export: give its state.',
    ]);
  });
});
