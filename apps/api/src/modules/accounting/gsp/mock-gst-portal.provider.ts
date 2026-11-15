import { createHash, randomBytes } from 'crypto';
import { Injectable } from '@nestjs/common';
import { isValidGstin } from '../../../common/utils/gstin';
import {
  type EinvoicePayload,
  type EwayBillPayload,
  type EwayBillResult,
  type EwayVehicleUpdate,
  type EwbCancelReason,
  type GspCredentials,
  GspError,
  type GspSession,
  type GstPortalProvider,
  type IrnCancelReason,
  type IrnResult,
} from './gst-portal.provider';

const DAY_MS = 24 * 60 * 60 * 1000;
const IST_OFFSET_MS = 330 * 60 * 1000;
const VEHICLE = /^([A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}|TR[A-Z0-9]{6,13})$/;
const validState = (code: number) => Number.isInteger(code) && ((code >= 1 && code <= 38) || code === 97 || code === 99);

/**
 * Until when an e-way bill is valid (rule 138(10)): a day per 200 km (20 km for over-dimensional cargo), each day
 * ending at midnight, counted from the day after it is generated; in Indian time.
 */
export function ewayBillValidity(from: Date, distanceKm: number, overDimensional = false): Date {
  const days = Math.max(1, Math.ceil(distanceKm / (overDimensional ? 20 : 200)));
  const ist = new Date(from.getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + days, 23, 59, 59) - IST_OFFSET_MS);
}
const base64url = (value: unknown) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');

/** The fiscal year a DD/MM/YYYY date falls in, as the portal writes it (2026-27). */
function fiscalYear(date: string): string {
  const [, month, year] = date.split('/').map(Number);
  const start = month >= 4 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/**
 * A stand-in for a GSP, for development and tests until a provider is chosen. It behaves like the Invoice Registration
 * Portal: the IRN is the SHA-256 of the seller's GSTIN, fiscal year, document type and number; a document registered
 * again returns its IRN; it checks what the portal checks first (GSTINs, PIN codes, HSN codes, totals); and an IRN can be
 * cancelled within 24 hours. It signs nothing: the "signed" invoice and QR code carry the data with a mock signature.
 * E-way bills likewise: a 12-digit number (a document already on a live bill gets that bill), validity from Part B by
 * distance, cancel within 24 hours, and vehicle changes while the bill is valid; its error codes resemble the e-way
 * bill system's. Any user name with a password of six or more characters signs in, except the password "invalid".
 */
@Injectable()
export class MockGstPortalProvider implements GstPortalProvider {
  readonly name = 'MOCK';
  private readonly issued = new Map<string, IrnResult & { cancelledAt: Date | null }>();
  private readonly ewayBills = new Map<string, EwayBillResult & { gstin: string; distance: number; overDimensional: boolean; cancelledAt: Date | null }>();
  private readonly ewayBillByDocument = new Map<string, string>();

  async authenticate(credentials: GspCredentials): Promise<GspSession> {
    if (!credentials.username.trim() || credentials.password.length < 6 || credentials.password === 'invalid') {
      throw new GspError('AUTH-1005', 'Invalid user name or password');
    }
    if (!isValidGstin(credentials.gstin)) throw new GspError('AUTH-1010', 'The GSTIN is not valid');
    return { gstin: credentials.gstin, token: randomBytes(16).toString('hex'), expiresAt: new Date(Date.now() + 6 * 60 * 60 * 1000) };
  }

  async generateIrn(session: GspSession, payload: EinvoicePayload): Promise<IrnResult> {
    this.validate(session, payload);
    const irn = createHash('sha256').update(`${payload.SellerDtls.Gstin}${fiscalYear(payload.DocDtls.Dt)}${payload.DocDtls.Typ}${payload.DocDtls.No}`).digest('hex');
    const existing = this.issued.get(irn);
    if (existing) {
      if (existing.cancelledAt) throw new GspError('2278', 'The IRN of this document has been cancelled; a cancelled document number cannot be registered again');
      return existing;
    }
    const ackDate = new Date();
    const ackNumber = (BigInt(`0x${irn.slice(0, 15)}`) % 10n ** 14n).toString().padStart(14, '0');
    const header = { alg: 'RS256', kid: 'MOCK', typ: 'JWT' };
    const qr = {
      SellerGstin: payload.SellerDtls.Gstin,
      BuyerGstin: payload.BuyerDtls.Gstin,
      DocNo: payload.DocDtls.No,
      DocTyp: payload.DocDtls.Typ,
      DocDt: payload.DocDtls.Dt,
      TotInvVal: payload.ValDtls.TotInvVal,
      ItemCnt: payload.ItemList.length,
      MainHsnCode: payload.ItemList[0].HsnCd,
      Irn: irn,
      IrnDt: ackDate.toISOString().slice(0, 19).replace('T', ' '),
    };
    const result: IrnResult & { cancelledAt: Date | null } = {
      irn,
      ackNumber: `1${ackNumber}`,
      ackDate,
      signedInvoice: `${base64url(header)}.${base64url({ data: JSON.stringify({ ...payload, Irn: irn }), iss: 'NIC (mock)' })}.${base64url('mock-signature')}`,
      signedQrCode: `${base64url(header)}.${base64url({ data: JSON.stringify(qr), iss: 'NIC (mock)' })}.${base64url('mock-signature')}`,
      cancelledAt: null,
    };
    this.issued.set(irn, result);
    return result;
  }

  async cancelIrn(_session: GspSession, irn: string, _reason: IrnCancelReason, _remark: string): Promise<{ irn: string; cancelledAt: Date }> {
    const issued = this.issued.get(irn);
    if (!issued) throw new GspError('2283', 'The IRN details are not found');
    if (issued.cancelledAt) throw new GspError('9999', 'The IRN is already cancelled');
    if (Date.now() - issued.ackDate.getTime() > DAY_MS) throw new GspError('2270', 'The allowed cancellation time limit (24 hours) is crossed');
    issued.cancelledAt = new Date();
    return { irn, cancelledAt: issued.cancelledAt };
  }

  async generateEwayBill(session: GspSession, payload: EwayBillPayload): Promise<EwayBillResult> {
    this.validateEwayBill(session, payload);
    const documentKey = `${payload.fromGstin}|${payload.docType}|${payload.docNo}`;
    const existing = this.ewayBills.get(this.ewayBillByDocument.get(documentKey) ?? '');
    if (existing && !existing.cancelledAt) return { ewayBillNo: existing.ewayBillNo, ewayBillDate: existing.ewayBillDate, validUpto: existing.validUpto };
    const ewayBillDate = new Date();
    const seed = createHash('sha256').update(`${documentKey}|${ewayBillDate.getTime()}|${randomBytes(4).toString('hex')}`).digest('hex');
    const digits = (BigInt(`0x${seed.slice(0, 15)}`) % 10n ** 11n).toString().padStart(11, '0');
    const overDimensional = payload.vehicleType === 'O';
    const partB = Boolean(payload.vehicleNo || payload.transDocNo);
    const bill = {
      ewayBillNo: `1${digits}`,
      ewayBillDate,
      validUpto: partB ? ewayBillValidity(ewayBillDate, payload.transDistance, overDimensional) : null,
      gstin: payload.fromGstin,
      distance: payload.transDistance,
      overDimensional,
      cancelledAt: null as Date | null,
    };
    this.ewayBills.set(bill.ewayBillNo, bill);
    this.ewayBillByDocument.set(documentKey, bill.ewayBillNo);
    return { ewayBillNo: bill.ewayBillNo, ewayBillDate, validUpto: bill.validUpto };
  }

  async cancelEwayBill(session: GspSession, ewayBillNo: string, _reason: EwbCancelReason, _remark: string): Promise<{ ewayBillNo: string; cancelledAt: Date }> {
    const bill = this.liveEwayBill(session, ewayBillNo);
    if (Date.now() - bill.ewayBillDate.getTime() > DAY_MS) throw new GspError('315', 'The e-way bill can be cancelled only within 24 hours of its generation');
    bill.cancelledAt = new Date();
    return { ewayBillNo, cancelledAt: bill.cancelledAt };
  }

  async updateEwayBillVehicle(session: GspSession, ewayBillNo: string, update: EwayVehicleUpdate): Promise<{ ewayBillNo: string; validUpto: Date | null; updatedAt: Date }> {
    const bill = this.liveEwayBill(session, ewayBillNo);
    if (bill.validUpto && bill.validUpto.getTime() < Date.now()) throw new GspError('336', 'The e-way bill has expired; its vehicle cannot be changed');
    if (update.transMode === '1' && !VEHICLE.test(update.vehicleNo ?? '')) throw new GspError('405', `The vehicle number ${update.vehicleNo ?? ''} is not valid`);
    if (update.transMode !== '1' && !update.transDocNo) throw new GspError('406', 'A transport document number is needed for rail, air or ship');
    if (!update.fromPlace.trim() || !validState(update.fromState)) throw new GspError('617', 'The place and state the vehicle changes at are needed');
    const updatedAt = new Date();
    // Part B entered for the first time starts the validity.
    if (!bill.validUpto) bill.validUpto = ewayBillValidity(updatedAt, bill.distance, bill.overDimensional);
    return { ewayBillNo, validUpto: bill.validUpto, updatedAt };
  }

  /** A bill of the GSTIN signed in that is not cancelled. */
  private liveEwayBill(session: GspSession, ewayBillNo: string) {
    if (session.expiresAt.getTime() < Date.now()) throw new GspError('AUTH-1036', 'The session has expired', true);
    const bill = this.ewayBills.get(ewayBillNo);
    if (!bill || bill.gstin !== session.gstin || bill.cancelledAt) throw new GspError('312', 'This e-way bill is either not generated by you or cancelled');
    return bill;
  }

  /** What the e-way bill system checks before anything else. */
  private validateEwayBill(session: GspSession, p: EwayBillPayload) {
    if (session.expiresAt.getTime() < Date.now()) throw new GspError('AUTH-1036', 'The session has expired', true);
    if (p.fromGstin !== session.gstin) throw new GspError('240', "The consignor's GSTIN is not the GSTIN signed in");
    if (p.toGstin !== 'URP' && !isValidGstin(p.toGstin)) throw new GspError('211', "The consignee's GSTIN is not valid");
    for (const pin of [p.fromPincode, p.toPincode]) {
      if (!Number.isInteger(pin) || pin < 100000 || pin > 999999) throw new GspError('614', `The PIN code ${pin} is not valid`);
    }
    for (const code of [p.fromStateCode, p.actFromStateCode, p.toStateCode, p.actToStateCode]) {
      if (!validState(code)) throw new GspError('617', `The state code ${code} is not valid`);
    }
    if (!p.itemList.length || p.itemList.length > 250) throw new GspError('600', 'An e-way bill has 1 to 250 items');
    for (const item of p.itemList) {
      if (!/^\d{4}(\d{2}){0,2}$/.test(String(item.hsnCode))) throw new GspError('600', `The HSN code ${item.hsnCode} of item ${item.itemNo} is not valid`);
    }
    if (!Number.isInteger(p.transDistance) || p.transDistance < 1 || p.transDistance > 4000) throw new GspError('702', `The distance ${p.transDistance} km is out of range (1 to 4000)`);
    if (p.vehicleNo && !VEHICLE.test(p.vehicleNo)) throw new GspError('405', `The vehicle number ${p.vehicleNo} is not valid`);
    const values = p.totalValue + p.cgstValue + p.sgstValue + p.igstValue + p.cessValue + p.cessNonAdvolValue + p.otherValue;
    if (Math.abs(values - p.totInvValue) > 2) throw new GspError('621', 'The total invoice value does not match its values');
  }

  /** What the portal checks before anything else. */
  private validate(session: GspSession, payload: EinvoicePayload) {
    if (session.expiresAt.getTime() < Date.now()) throw new GspError('AUTH-1036', 'The session has expired', true);
    if (payload.SellerDtls.Gstin !== session.gstin) throw new GspError('2258', "The seller's GSTIN is not the GSTIN signed in");
    if (!isValidGstin(payload.BuyerDtls.Gstin)) throw new GspError('3028', "The buyer's GSTIN is not valid");
    if (payload.BuyerDtls.Gstin === payload.SellerDtls.Gstin) throw new GspError('2211', "The buyer's GSTIN is the seller's");
    for (const party of [payload.SellerDtls, payload.BuyerDtls]) {
      if (!Number.isInteger(party.Pin) || party.Pin < 100000 || party.Pin > 999999) throw new GspError('2265', `The PIN code ${party.Pin} is not valid`);
    }
    if (!payload.ItemList.length) throw new GspError('2172', 'The invoice has no items');
    for (const item of payload.ItemList) {
      if (!/^\d{4}(\d{2}){0,2}$/.test(item.HsnCd)) throw new GspError('2176', `The HSN code ${item.HsnCd} of item ${item.SlNo} is not valid`);
    }
    const items = payload.ItemList.reduce((sum, i) => sum + i.TotItemVal, 0);
    if (Math.abs(items + payload.ValDtls.RndOffAmt - payload.ValDtls.TotInvVal) > 1) throw new GspError('2189', 'The total invoice value does not match the items');
  }
}
