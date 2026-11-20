import { Prisma } from '@prisma/client';
import { businessDate } from '../../../common/utils/business-date';
import { isValidGstin } from '../../../common/utils/gstin';
import { uqcFor } from '../tax/gstr1';
import { portalDate } from './einvoice-payload';
import type { EwayBillItemPayload, EwayBillPayload } from './gst-portal.provider';

const D = (v: Prisma.Decimal.Value | null | undefined) => new Prisma.Decimal(v ?? 0);
const n2 = (v: Prisma.Decimal.Value) => Number(new Prisma.Decimal(v).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP));
const PIN = /^[1-9]\d{5}$/;
const STATE = /^\d{2}$/;
/** Vehicle numbers as the e-way bill system takes them (KA01AB1234), or a temporary registration (TR…). */
export const VEHICLE_NUMBER = /^([A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}|TR[A-Z0-9]{6,13})$/;
/** The e-way bill system's document numbers: up to 16 letters, digits, "/" or "-". */
const DOCUMENT_NUMBER = /^[A-Za-z0-9/-]{1,16}$/;

/** A vehicle number as the portal takes it: capitals, no spaces or dashes. */
export const normaliseVehicleNumber = (raw: string | null | undefined) => (raw ?? '').toUpperCase().replace(/[\s-]/g, '');

const SUB_SUPPLY: Record<string, string> = {
  SUPPLY: '1',
  IMPORT: '2',
  EXPORT: '3',
  JOB_WORK: '4',
  SALES_RETURN: '7',
  OTHERS: '8',
  SKD_CKD: '9',
  LINE_SALES: '10',
  RECIPIENT_NOT_KNOWN: '11',
  EXHIBITION: '12',
};
const DOC_TYPE: Record<string, EwayBillPayload['docType']> = {
  TAX_INVOICE: 'INV',
  BILL_OF_SUPPLY: 'BIL',
  DELIVERY_CHALLAN: 'CHL',
  CREDIT_NOTE: 'CNT',
  BILL_OF_ENTRY: 'BOE',
  OTHERS: 'OTH',
  DEBIT_NOTE: 'OTH',
};
const TRANSACTION: Record<string, EwayBillPayload['transactionType']> = { REGULAR: 1, BILL_TO_SHIP_TO: 2, BILL_FROM_DISPATCH_FROM: 3, COMBINATION: 4 };
export const TRANSPORT_MODE: Record<string, EwayBillPayload['transMode']> = { ROAD: '1', RAIL: '2', AIR: '3', SHIP: '4' };

export type EwayBillSource = {
  supplyType: string;
  subType: string;
  transactionType: string;
  documentType: string;
  documentNumber: string;
  documentDate: Date;
  fromGstin: string | null;
  fromName: string;
  fromAddress1: string | null;
  fromAddress2: string | null;
  fromPlace: string | null;
  fromPincode: string | null;
  fromStateCode: string | null;
  toGstin: string | null;
  toName: string;
  toAddress1: string | null;
  toAddress2: string | null;
  toPlace: string | null;
  toPincode: string | null;
  toStateCode: string | null;
  /** Where the goods are delivered when it is not toStateCode: an export billed to "Other Country" (99), delivered to the port's state. */
  actualToStateCode?: string | null;
  transporterId: string | null;
  transporterName: string | null;
  transportMode: string;
  transDocNumber: string | null;
  transDocDate: Date | null;
  vehicleNumber: string | null;
  vehicleType: string;
  distanceKm: number | null;
  totalValue: Prisma.Decimal.Value;
  cgstValue: Prisma.Decimal.Value;
  sgstValue: Prisma.Decimal.Value;
  igstValue: Prisma.Decimal.Value;
  cessValue: Prisma.Decimal.Value;
  remarks?: string | null;
  items: {
    productName: string;
    description: string | null;
    hsnCode: string;
    quantity: Prisma.Decimal.Value;
    unit: string;
    taxableAmount: Prisma.Decimal.Value;
    gstRate: Prisma.Decimal.Value;
    cgst: Prisma.Decimal.Value;
    sgst: Prisma.Decimal.Value;
    igst: Prisma.Decimal.Value;
    cess: Prisma.Decimal.Value;
  }[];
};

/**
 * An e-way bill as the e-way bill system takes it, or what it lacks: the document, both parties' address, place, PIN
 * code and state, an HSN code and quantity on every item, the distance (1 to 4,000 km), and Part B (a vehicle number
 * by road; a transport document by rail, air or ship). A consignee without a GSTIN is "URP" (unregistered person).
 * Each item's rates come from its GST (IGST, or CGST and SGST halves) and cess; what the total holds beyond the items'
 * values (rounding) is "other value".
 */
export function buildEwayBillPayload(bill: EwayBillSource, now = new Date()): { payload: EwayBillPayload | null; problems: string[] } {
  const problems: string[] = [];
  const vehicleNo = normaliseVehicleNumber(bill.vehicleNumber);
  const docNo = bill.documentNumber?.trim() ?? '';
  if (!DOCUMENT_NUMBER.test(docNo)) problems.push(`The document number ${docNo || '(none)'} is not one the portal takes (up to 16 letters, digits, "/" or "-").`);
  // A calendar date, against today in India (the e-way bill system's clock): compared with the UTC instant, a document
  // dated today looked like it was in the future between midnight and 05:30 IST.
  if (bill.documentDate.getTime() > businessDate(now, 'Asia/Kolkata').getTime()) problems.push('The document date is in the future.');
  if (!isValidGstin(bill.fromGstin)) problems.push("The consignor's GSTIN is missing or not valid.");
  if (!bill.fromAddress1?.trim()) problems.push("The consignor's address is missing.");
  if (!bill.fromPlace?.trim()) problems.push("The consignor's place is missing.");
  if (!PIN.test(bill.fromPincode?.trim() ?? '')) problems.push("The consignor's PIN code is missing or not valid.");
  if (!STATE.test(bill.fromStateCode ?? '')) problems.push("The consignor's state is missing.");
  if (!bill.toName?.trim()) problems.push("The consignee's name is missing.");
  if (!bill.toAddress1?.trim()) problems.push("The consignee's address is missing.");
  if (!bill.toPlace?.trim()) problems.push("The consignee's place is missing.");
  if (!PIN.test(bill.toPincode?.trim() ?? '')) problems.push("The consignee's PIN code is missing or not valid.");
  if (!STATE.test(bill.toStateCode ?? '')) problems.push("The consignee's state is missing.");
  if (bill.actualToStateCode && !STATE.test(bill.actualToStateCode)) problems.push('The state the goods are delivered to is not a state code.');
  if (bill.toStateCode === '99' && !bill.actualToStateCode) problems.push('An export to another country is delivered to the port of export: give its state.');
  if (!(bill.transactionType in TRANSACTION)) problems.push(`The transaction type ${bill.transactionType} is not one the portal takes.`);
  if (!(bill.subType in SUB_SUPPLY)) problems.push(`The sub-type ${bill.subType} is not one the portal takes.`);
  if (!bill.items.length) problems.push('The e-way bill has no items.');
  const noHsn = bill.items.filter((i) => !/^\d{4}(\d{2}){0,2}$/.test(i.hsnCode?.trim() ?? '')).length;
  if (noHsn) problems.push(`${noHsn} item${noHsn === 1 ? ' has' : 's have'} no valid HSN code.`);
  const noQty = bill.items.filter((i) => D(i.quantity).lte(0)).length;
  if (noQty) problems.push(`${noQty} item${noQty === 1 ? ' has' : 's have'} no quantity.`);
  const taxable = bill.items.reduce((sum, i) => sum.add(D(i.taxableAmount)), new Prisma.Decimal(0));
  if (bill.items.length && taxable.lte(0)) problems.push('The taxable value must be more than nothing.');
  if (!bill.distanceKm || bill.distanceKm < 1 || bill.distanceKm > 4000) problems.push('The distance must be 1 to 4,000 km.');
  const mode = TRANSPORT_MODE[bill.transportMode];
  if (!mode) problems.push(`The transport mode ${bill.transportMode} is not one the portal takes.`);
  else if (mode === '1' && !VEHICLE_NUMBER.test(vehicleNo)) problems.push(vehicleNo ? `The vehicle number ${vehicleNo} is not valid (like KA01AB1234).` : 'A vehicle number is needed by road.');
  else if (mode !== '1' && (!bill.transDocNumber?.trim() || !bill.transDocDate)) problems.push('A transport document number and date are needed by rail, air or ship.');
  if (problems.length) return { payload: null, problems };

  const itemList: EwayBillItemPayload[] = bill.items.map((item, i) => {
    // An item that carries no tax (an export or SEZ supply under a letter of undertaking) goes with no rates.
    const taxed = D(item.igst).add(D(item.cgst)).add(D(item.sgst)).gt(0);
    const rate = taxed ? Number(D(item.gstRate)) : 0;
    const interState = D(item.igst).gt(0);
    const itemTaxable = D(item.taxableAmount);
    const cessRate = itemTaxable.gt(0) ? n2(D(item.cess).mul(100).div(itemTaxable)) : 0;
    const hsn = item.hsnCode.trim();
    const unit = uqcFor(item.unit, hsn);
    return {
      itemNo: i + 1,
      productName: item.productName.slice(0, 100),
      ...(item.description?.trim() ? { productDesc: item.description.trim().slice(0, 100) } : {}),
      hsnCode: Number(hsn),
      quantity: Number(D(item.quantity).toDecimalPlaces(3)),
      qtyUnit: unit === 'NA' ? 'OTH' : unit,
      taxableAmount: n2(itemTaxable),
      sgstRate: interState ? 0 : rate / 2,
      cgstRate: interState ? 0 : rate / 2,
      igstRate: interState ? rate : 0,
      cessRate,
      cessNonadvol: 0,
    };
  });
  const values = taxable.add(D(bill.cgstValue)).add(D(bill.sgstValue)).add(D(bill.igstValue)).add(D(bill.cessValue));
  const toGstin = isValidGstin(bill.toGstin) ? bill.toGstin!.trim().toUpperCase() : 'URP';
  const payload: EwayBillPayload = {
    supplyType: bill.supplyType === 'INWARD' ? 'I' : 'O',
    subSupplyType: SUB_SUPPLY[bill.subType],
    ...(bill.subType === 'OTHERS' ? { subSupplyDesc: (bill.remarks?.trim() || 'Others').slice(0, 20) } : {}),
    docType: DOC_TYPE[bill.documentType] ?? 'OTH',
    docNo,
    docDate: portalDate(bill.documentDate),
    fromGstin: bill.fromGstin!.trim().toUpperCase(),
    fromTrdName: bill.fromName.trim().slice(0, 100),
    fromAddr1: bill.fromAddress1!.trim().slice(0, 120),
    ...(bill.fromAddress2?.trim() ? { fromAddr2: bill.fromAddress2.trim().slice(0, 120) } : {}),
    fromPlace: bill.fromPlace!.trim().slice(0, 50),
    fromPincode: Number(bill.fromPincode!.trim()),
    fromStateCode: Number(bill.fromStateCode),
    actFromStateCode: Number(bill.fromStateCode),
    toGstin,
    toTrdName: bill.toName.trim().slice(0, 100),
    toAddr1: bill.toAddress1!.trim().slice(0, 120),
    ...(bill.toAddress2?.trim() ? { toAddr2: bill.toAddress2.trim().slice(0, 120) } : {}),
    toPlace: bill.toPlace!.trim().slice(0, 50),
    toPincode: Number(bill.toPincode!.trim()),
    toStateCode: Number(bill.toStateCode),
    actToStateCode: Number(bill.actualToStateCode ?? bill.toStateCode),
    transactionType: TRANSACTION[bill.transactionType],
    totalValue: n2(taxable),
    cgstValue: n2(D(bill.cgstValue)),
    sgstValue: n2(D(bill.sgstValue)),
    igstValue: n2(D(bill.igstValue)),
    cessValue: n2(D(bill.cessValue)),
    cessNonAdvolValue: 0,
    otherValue: n2(D(bill.totalValue).sub(values)),
    totInvValue: n2(D(bill.totalValue)),
    ...(bill.transporterId?.trim() ? { transporterId: bill.transporterId.trim().toUpperCase() } : {}),
    ...(bill.transporterName?.trim() ? { transporterName: bill.transporterName.trim().slice(0, 100) } : {}),
    transMode: mode!,
    transDistance: bill.distanceKm!,
    ...(bill.transDocNumber?.trim() ? { transDocNo: bill.transDocNumber.trim().slice(0, 15) } : {}),
    ...(bill.transDocDate ? { transDocDate: portalDate(bill.transDocDate) } : {}),
    ...(mode === '1' ? { vehicleNo, vehicleType: bill.vehicleType === 'ODC' ? ('O' as const) : ('R' as const) } : {}),
    itemList,
  };
  return { payload, problems: [] };
}
