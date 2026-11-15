import { createHash, randomBytes } from 'crypto';
import { Injectable } from '@nestjs/common';
import { isValidGstin } from '../../../common/utils/gstin';
import { type EinvoicePayload, type GspCredentials, GspError, type GspSession, type GstPortalProvider, type IrnCancelReason, type IrnResult } from './gst-portal.provider';

const DAY_MS = 24 * 60 * 60 * 1000;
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
 * Any user name with a password of six or more characters signs in, except the password "invalid".
 */
@Injectable()
export class MockGstPortalProvider implements GstPortalProvider {
  readonly name = 'MOCK';
  private readonly issued = new Map<string, IrnResult & { cancelledAt: Date | null }>();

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
