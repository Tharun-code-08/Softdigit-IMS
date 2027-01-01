import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  type EwayAbility,
  type EinvoicePayload,
  type EwayBillPayload,
  type EwayBillResult,
  type EwayExtension,
  type EwayVehicleUpdate,
  type EwbCancelReason,
  type GspCredentials,
  GspError,
  type GspSession,
  type GstinDetails,
  type GstPortalProvider,
  IRN_CANCEL_REASONS,
  type IrnCancelReason,
  type IrnResult,
} from './gst-portal.provider';
import { fromNicGstinDetails, parseIstTimestamp, portalError } from './nic-format';

/**
 * Adaequare, a licensed GST Suvidha Provider (its "enriched" API). Two sign-ins:
 * - SoftDigit's own app ID and secret (ADAEQUARE_APP_ID / ADAEQUARE_APP_SECRET) buy a bearer token for all shops;
 * - each GSTIN's API user, made by the shop on the e-invoice portal "through GSP: Adaequare", goes as `user_name`,
 *   `password` and `gstin` headers on every call, with a fresh `requestid`.
 * Adaequare takes the portal's own (NIC) e-invoice schema, so the payload this app builds is sent as it is.
 *
 * Built from two open-source integrations (ERPNext v13 and e-smart), not yet run against Adaequare's sandbox: the
 * routes both agree on are used; standalone e-way bills are refused until the sandbox confirms them.
 */
export const ADAEQUARE = 'ADAEQUARE';

type Environment = 'sandbox' | 'production';
const ORIGIN = 'https://gsp.adaequare.com';
/** The sandbox is the same host under /test; signing in is the same for both (Adaequare's API details page). */
const BASES: Record<Environment, string> = { sandbox: `${ORIGIN}/test`, production: ORIGIN };
const AUTH_URL = `${ORIGIN}/gsp/authenticate?grant_type=token`;
/** The app token is renewed this long before Adaequare says it ends. */
const TOKEN_MARGIN_MS = 5 * 60 * 1000;
/** When Adaequare does not say how long its token lasts. */
const DEFAULT_TOKEN_MS = 60 * 60 * 1000;
/**
 * A GSTIN's API user is checked again after this long (or after a restart). Checks may count against the yearly call
 * allowance, so not often; a user the portal stops accepting fails its next call anyway.
 */
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
/** A document number no shop uses: looking it up proves the API user works without registering anything. */
const PROBE_DOC = { doctype: 'INV', docnum: 'SDVERIFY000001', docdate: '01/04/2020' };
/** The portal's "not found" answers to that lookup: the API user was accepted. */
const NOT_FOUND = new Set(['2148', '2154', '2283']);
const TIMEOUT_MS = 30_000;
/** The portal's "duplicate IRN": the document is already registered. */
const DUPLICATE_IRN = '2150';

type Fetch = (input: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ status: number; text(): Promise<string> }>;
type Envelope = { success?: unknown; message?: unknown; result?: unknown; info?: unknown };

const isTrue = (v: unknown) => v === true || v === 'true';

/** The first portal error in Adaequare's message ("2150 : Duplicate IRN" or several joined), with its code. */
export function adaequareError(envelope: Envelope | null): GspError {
  const message = typeof envelope?.message === 'string' ? envelope.message : '';
  if (!message.trim()) return new GspError('GSP', 'The GST portal refused the request');
  // A duplicate anywhere in the list means the document is already registered.
  if (new RegExp(`(^|\\D)${DUPLICATE_IRN}\\s*:`).test(message)) return new GspError(DUPLICATE_IRN, 'Duplicate IRN');
  const first = /(\d{1,5})\s*:\s*([^:]*?)(?=\s*,?\s*\d{1,5}\s*:|$)/s.exec(message);
  return first ? new GspError(first[1], first[2].trim().replace(/,$/, '') || message.trim()) : portalError(message);
}

/** The e-invoice the portal returned (generate or look up by document). */
function irnFrom(result: unknown): IrnResult {
  const m = (Array.isArray(result) ? result[0] : result) as { Irn?: string; AckNo?: number | string; AckDt?: string; SignedInvoice?: string; SignedQRCode?: string } | null;
  const ackDate = parseIstTimestamp(m?.AckDt);
  if (!m?.Irn || m.AckNo === undefined || m.AckNo === null || !ackDate || !m.SignedInvoice || !m.SignedQRCode) throw new GspError('BAD_RESPONSE', 'Adaequare returned an incomplete e-invoice');
  return { irn: m.Irn, ackNumber: String(m.AckNo), ackDate, signedInvoice: m.SignedInvoice, signedQrCode: m.SignedQRCode };
}

@Injectable()
export class AdaequareProvider implements GstPortalProvider {
  readonly name = ADAEQUARE;
  /** None yet: see the e-way bill methods below. */
  readonly ewayAbilities: readonly EwayAbility[] = [];

  /** Plain fields, not constructor arguments, so Nest can build it; tests replace them. */
  env: Environment = process.env.ADAEQUARE_ENV === 'production' ? 'production' : 'sandbox';
  appId = process.env.ADAEQUARE_APP_ID?.trim() ?? '';
  appSecret = process.env.ADAEQUARE_APP_SECRET?.trim() ?? '';
  http: Fetch = (url, init) => fetch(url, init);

  private appToken: { value: string; expiresAt: number } | null = null;

  /** Offered only once SoftDigit's app ID and secret are set. */
  configured(): boolean {
    return Boolean(this.appId && this.appSecret);
  }

  private async send(url: string, init: { method: 'GET' | 'POST'; headers: Record<string, string>; body?: unknown }): Promise<{ status: number; json: Envelope | null; text: string }> {
    const headers: Record<string, string> = { Accept: 'application/json', ...init.headers };
    if (init.body !== undefined) headers['Content-Type'] = 'application/json';
    let status: number;
    let text: string;
    try {
      const res = await this.http(url, { method: init.method, headers, body: init.body === undefined ? undefined : JSON.stringify(init.body), signal: AbortSignal.timeout(TIMEOUT_MS) });
      status = res.status;
      text = await res.text();
    } catch (error) {
      throw new GspError('NETWORK', `Adaequare could not be reached: ${(error as Error).message}`, true);
    }
    let json: Envelope | null = null;
    try {
      json = text ? (JSON.parse(text) as Envelope) : null;
    } catch {
      json = null;
    }
    if (status >= 500 || status === 429) throw new GspError(`HTTP-${status}`, `Adaequare answered ${status}`, true);
    return { status, json, text };
  }

  /** SoftDigit's bearer token, kept until shortly before it ends. */
  private async bearer(): Promise<string> {
    if (this.appToken && this.appToken.expiresAt - TOKEN_MARGIN_MS > Date.now()) return this.appToken.value;
    if (!this.configured()) throw new GspError('NOT_CONFIGURED', 'Adaequare is not set up on this server');
    const { status, json } = await this.send(AUTH_URL, { method: 'POST', headers: { gspappid: this.appId, gspappsecret: this.appSecret } });
    const body = json as { access_token?: unknown; token_type?: unknown; expires_in?: unknown } | null;
    if (status >= 400 || typeof body?.access_token !== 'string' || !body.access_token) {
      // SoftDigit's own keys were refused: not the shop's fault and not fixed by retrying.
      throw new GspError('GSP_APP_AUTH', 'Adaequare refused SoftDigit’s app credentials');
    }
    const type = typeof body.token_type === 'string' && body.token_type ? body.token_type : 'Bearer';
    const seconds = Number(body.expires_in);
    const value = `${type.charAt(0).toUpperCase()}${type.slice(1)} ${body.access_token}`;
    this.appToken = { value, expiresAt: Date.now() + (Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : DEFAULT_TOKEN_MS) };
    return value;
  }

  /** One call for a GSTIN; an expired token is reported as such so the caller signs in again once. */
  private async call(session: GspSession, path: string, init: { method: 'GET' | 'POST'; body?: unknown; query?: Record<string, string> }): Promise<unknown> {
    const credentials = session.credentials;
    if (!credentials) throw new GspError('AUTH-1036', 'The session has expired', true);
    const query = init.query ? `?${new URLSearchParams(init.query).toString()}` : '';
    const { status, json } = await this.send(`${BASES[this.env]}${path}${query}`, {
      method: init.method,
      headers: { Authorization: await this.bearer(), user_name: credentials.username, password: credentials.password, gstin: credentials.gstin, requestid: randomUUID() },
      body: init.body,
    });
    if (status === 401 || status === 403) {
      this.appToken = null;
      throw new GspError('AUTH-1036', 'The session has expired', true);
    }
    if (!json || typeof json !== 'object') throw new GspError('BAD_RESPONSE', 'Adaequare sent an answer this app does not understand', true);
    if (!isTrue(json.success)) throw adaequareError(json);
    return json.result;
  }

  /**
   * Gets SoftDigit's token, then checks the GSTIN's API user by looking up a document that does not exist: that lookup
   * goes to the portal under the shop's own user, so "not found" should mean the user was accepted. (A taxpayer lookup
   * may be answered from Adaequare's own copy, which Adaequare has a separate "sync" call for. Adaequare's sandbox
   * accepts any password on every call, so whether a wrong one is refused is only known once it runs in production.)
   */
  async authenticate(credentials: GspCredentials): Promise<GspSession> {
    await this.bearer();
    // The token itself is SoftDigit's and is fetched per call; the session only marks when to check the API user again.
    const session: GspSession = { gstin: credentials.gstin, token: 'adaequare', expiresAt: new Date(Date.now() + SESSION_MS), credentials };
    for (let attempt = 0; ; attempt += 1) {
      try {
        await this.call(session, '/enriched/ei/api/invoice/irnbydocdetails', { method: 'GET', query: PROBE_DOC });
        return session;
      } catch (error) {
        if (!(error instanceof GspError)) throw error;
        if (NOT_FOUND.has(error.code)) return session;
        // Refused once: SoftDigit's token may have just ended, so try with a fresh one; refused again, it is the API user.
        if (error.code === 'AUTH-1036') {
          if (attempt === 0) continue;
          throw new GspError('AUTH-1005', 'The GST portal refused this API user name or password');
        }
        if (!error.retryable && error.code !== 'GSP_APP_AUTH' && error.code !== 'NOT_CONFIGURED') throw new GspError(`AUTH-${error.code}`, error.message);
        throw error;
      }
    }
  }

  async generateIrn(session: GspSession, payload: EinvoicePayload): Promise<IrnResult> {
    try {
      return irnFrom(await this.call(session, '/enriched/ei/api/invoice', { method: 'POST', body: payload }));
    } catch (error) {
      if (!(error instanceof GspError) || error.code !== DUPLICATE_IRN) throw error;
      // Already registered (a retry after a lost answer): the portal's own copy is the answer.
      const { Typ, No, Dt } = payload.DocDtls;
      return irnFrom(await this.call(session, '/enriched/ei/api/invoice/irnbydocdetails', { method: 'GET', query: { doctype: Typ, docnum: No, docdate: Dt } }));
    }
  }

  async cancelIrn(session: GspSession, irn: string, reason: IrnCancelReason, remark: string): Promise<{ irn: string; cancelledAt: Date }> {
    const result = (await this.call(session, '/enriched/ei/api/invoice/cancel', { method: 'POST', body: { Irn: irn, Cnlrsn: IRN_CANCEL_REASONS[reason], Cnlrem: remark } })) as { Irn?: string; CancelDate?: string } | null;
    return { irn: result?.Irn ?? irn, cancelledAt: parseIstTimestamp(result?.CancelDate) ?? new Date() };
  }

  // Standalone e-way bills go through Adaequare's separate e-way bill API (and the shop's e-way bill API user); its
  // routes are not confirmed yet, so these are refused plainly until a sandbox run.
  async generateEwayBill(_session: GspSession, _payload: EwayBillPayload): Promise<EwayBillResult> {
    throw this.notYet('Generating e-way bills');
  }

  async cancelEwayBill(_session: GspSession, _ewayBillNo: string, _reason: EwbCancelReason, _remark: string): Promise<{ ewayBillNo: string; cancelledAt: Date }> {
    throw this.notYet('Cancelling e-way bills');
  }

  async updateEwayBillVehicle(_session: GspSession, _ewayBillNo: string, _update: EwayVehicleUpdate): Promise<{ ewayBillNo: string; validUpto: Date | null; updatedAt: Date }> {
    throw this.notYet('Updating the vehicle');
  }

  async extendEwayBill(_session: GspSession, _ewayBillNo: string, _extension: EwayExtension): Promise<{ ewayBillNo: string; validUpto: Date; updatedAt: Date }> {
    throw this.notYet('Extending the validity');
  }

  async updateEwayBillTransporter(_session: GspSession, _ewayBillNo: string, _transporterId: string): Promise<{ ewayBillNo: string; transporterId: string; updatedAt: Date }> {
    throw this.notYet('Changing the transporter');
  }

  private notYet(what: string): GspError {
    return new GspError('NOT_SUPPORTED', `${what} is not available through Adaequare yet`);
  }

  async lookupGstin(session: GspSession, gstin: string): Promise<GstinDetails> {
    const result = await this.call(session, '/enriched/ei/api/master/gstin', { method: 'GET', query: { gstin } });
    if (!result || typeof result !== 'object') throw new GspError('BAD_RESPONSE', 'Adaequare returned no taxpayer details');
    return fromNicGstinDetails(result as Record<string, unknown>, gstin);
  }
}
