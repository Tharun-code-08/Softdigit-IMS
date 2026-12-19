import { ADAEQUARE, AdaequareProvider, adaequareError } from './adaequare.provider';
import type { EinvoicePayload, GspSession } from './gst-portal.provider';
import { GspError } from './gst-portal.provider';

type Call = { url: string; method: string; headers: Record<string, string>; body?: unknown };
type Answer = { status?: number; body?: unknown } | Error;

const APP_TOKEN = { access_token: 'app-token', token_type: 'bearer', expires_in: 3600 };

/** A provider whose HTTP is a list of canned answers; the calls it made are kept. */
function provider(...answers: Answer[]) {
  const p = new AdaequareProvider();
  p.env = 'sandbox';
  p.appId = 'softdigit-app';
  p.appSecret = 'softdigit-secret';
  const calls: Call[] = [];
  p.http = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined });
    const a = answers.shift();
    if (!a) throw new Error('no answer queued');
    if (a instanceof Error) throw a;
    return { status: a.status ?? 200, text: async () => (typeof a.body === 'string' ? a.body : JSON.stringify(a.body ?? {})) };
  };
  return { p, calls };
}

const credentials = { gstin: '29AAACW1234K1Z5', username: 'welsolved_api', password: 'api-pass' };
const session: GspSession = { gstin: credentials.gstin, token: 'adaequare', expiresAt: new Date(Date.now() + 3600_000), credentials };
const gstinResult = { Gstin: '29AAACW1234K1Z5', LegalName: 'Welsolved Pvt Ltd', TradeName: 'Welsolved', AddrBno: '12', AddrBnm: 'Tower', AddrSt: 'MG Road', AddrLoc: 'Bengaluru', StateCode: 29, AddrPncd: 560001, TxpType: 'REG', Status: 'ACT', DtReg: '01/07/2017', DtDReg: null };
const irnResult = { AckNo: 112010000001234, AckDt: '2026-12-16 10:15:00', Irn: 'a'.repeat(64), SignedInvoice: 'signed.invoice.jws', SignedQRCode: 'signed.qr.jws', Status: 'ACT' };

const einvoice: EinvoicePayload = {
  Version: '1.1',
  TranDtls: { TaxSch: 'GST', SupTyp: 'B2B', RegRev: 'N', IgstOnIntra: 'N' },
  DocDtls: { Typ: 'INV', No: 'INV/7', Dt: '16/12/2026' },
  SellerDtls: { Gstin: '29AAACW1234K1Z5', LglNm: 'Welsolved Pvt Ltd', Addr1: '12 MG Road', Loc: 'Bengaluru', Pin: 560001, Stcd: '29' },
  BuyerDtls: { Gstin: '33GSPTN1882G1Z3', LglNm: 'Buyer Ltd', Addr1: '2 Link Road', Loc: 'Chennai', Pin: 600001, Stcd: '33', Pos: '33' },
  ItemList: [{ SlNo: '1', PrdDesc: 'Rice', IsServc: 'N', HsnCd: '1006', Qty: 10, Unit: 'KGS', UnitPrice: 50, TotAmt: 500, Discount: 0, AssAmt: 500, GstRt: 5, IgstAmt: 25, CgstAmt: 0, SgstAmt: 0, CesRt: 0, CesAmt: 0, CesNonAdvlAmt: 0, TotItemVal: 525 }],
  ValDtls: { AssVal: 500, CgstVal: 0, SgstVal: 0, IgstVal: 25, CesVal: 0, Discount: 0, RndOffAmt: 0, TotInvVal: 525 },
};

async function refusal(promise: Promise<unknown>): Promise<GspError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(GspError);
    return error as GspError;
  }
  throw new Error('expected a refusal');
}

describe('AdaequareProvider', () => {
  it('is offered only with SoftDigit’s app ID and secret', () => {
    const p = new AdaequareProvider();
    p.appId = '';
    p.appSecret = '';
    expect(p.name).toBe(ADAEQUARE);
    expect(p.configured()).toBe(false);
    p.appId = 'id';
    expect(p.configured()).toBe(false);
    p.appSecret = 'secret';
    expect(p.configured()).toBe(true);
  });

  it('signs in with SoftDigit’s app keys, then checks the GSTIN’s API user by looking up a document that does not exist', async () => {
    // What the sandbox answers (2026-12-16) for a document never registered.
    const { p, calls } = provider({ body: APP_TOKEN }, { body: { success: false, message: '2154 : IRN details are not found' } });
    const s = await p.authenticate(credentials);
    expect(s).toMatchObject({ gstin: credentials.gstin, credentials });
    expect(s.expiresAt.getTime()).toBeGreaterThan(Date.now());

    expect(calls[0].url).toBe('https://gsp.adaequare.com/gsp/authenticate?grant_type=token');
    expect(calls[0].method).toBe('POST');
    expect(calls[0].headers).toMatchObject({ gspappid: 'softdigit-app', gspappsecret: 'softdigit-secret' });
    expect(calls[0].headers.user_name).toBeUndefined();

    expect(calls[1].url).toBe('https://gsp.adaequare.com/test/enriched/ei/api/invoice/irnbydocdetails?doctype=INV&docnum=SDVERIFY000001&docdate=01%2F04%2F2020');
    expect(s.expiresAt.getTime()).toBeGreaterThan(Date.now() + 6 * 24 * 3600_000);
    expect(calls[1].headers).toMatchObject({ Authorization: 'Bearer app-token', user_name: 'welsolved_api', password: 'api-pass', gstin: '29AAACW1234K1Z5' });
    expect(calls[1].headers.requestid).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('keeps SoftDigit’s token between GSTINs and sends a fresh request id each time', async () => {
    const { p, calls } = provider({ body: APP_TOKEN }, { body: { success: false, message: '2148 : Requested IRN data is not available' } }, { body: { success: 'false', message: '2154 : IRN details are not found' } });
    await p.authenticate(credentials);
    await p.authenticate({ ...credentials, gstin: '33GSPTN1882G1Z3' });
    expect(calls).toHaveLength(3);
    expect(calls[2].headers.gstin).toBe('33GSPTN1882G1Z3');
    expect(calls[2].headers.requestid).not.toBe(calls[1].headers.requestid);
  });

  it('refuses a wrong API user name or password', async () => {
    const { p } = provider({ body: APP_TOKEN }, { body: { success: false, message: '1005 : Invalid Token' } });
    const error = await refusal(p.authenticate(credentials));
    expect(error.code).toBe('AUTH-1005');
    expect(error.retryable).toBe(false);
  });

  it('refuses the API user when the portal turns the call away twice', async () => {
    const { p, calls } = provider({ body: APP_TOKEN }, { status: 401 }, { body: APP_TOKEN }, { status: 403 });
    const error = await refusal(p.authenticate(credentials));
    expect(error.code).toBe('AUTH-1005');
    expect(calls).toHaveLength(4);
  });

  it('says so when SoftDigit’s own keys are missing or refused', async () => {
    const unset = new AdaequareProvider();
    unset.appId = '';
    unset.appSecret = '';
    expect((await refusal(unset.authenticate(credentials))).code).toBe('NOT_CONFIGURED');

    const { p } = provider({ status: 401, body: { error: 'invalid_client' } });
    expect((await refusal(p.authenticate(credentials))).code).toBe('GSP_APP_AUTH');
  });

  it('registers an e-invoice with the portal’s own schema, unchanged', async () => {
    const { p, calls } = provider({ body: APP_TOKEN }, { body: { success: true, message: 'IRN generated successfully', result: irnResult } });
    const result = await p.generateIrn(session, einvoice);
    expect(calls[1]).toMatchObject({ url: 'https://gsp.adaequare.com/test/enriched/ei/api/invoice', method: 'POST', body: einvoice });
    expect(result).toEqual({ irn: irnResult.Irn, ackNumber: '112010000001234', ackDate: new Date('2026-12-16T10:15:00+05:30'), signedInvoice: 'signed.invoice.jws', signedQrCode: 'signed.qr.jws' });
  });

  it('calls production when told to', async () => {
    const { p, calls } = provider({ body: APP_TOKEN }, { body: { success: true, result: irnResult } });
    p.env = 'production';
    await p.generateIrn(session, einvoice);
    expect(calls[0].url).toBe('https://gsp.adaequare.com/gsp/authenticate?grant_type=token');
    expect(calls[1].url).toBe('https://gsp.adaequare.com/enriched/ei/api/invoice');
  });

  it('returns the existing IRN for a document already registered', async () => {
    const { p, calls } = provider(
      { body: APP_TOKEN },
      { body: { success: false, message: '2150 : Duplicate IRN', result: [{ InfCd: 'DUPIRN', Desc: { AckNo: 1, AckDt: '2026-12-16 10:15:00', Irn: irnResult.Irn } }] } },
      { body: { success: true, result: irnResult } },
    );
    const result = await p.generateIrn(session, einvoice);
    expect(calls[2].url).toBe('https://gsp.adaequare.com/test/enriched/ei/api/invoice/irnbydocdetails?doctype=INV&docnum=INV%2F7&docdate=16%2F12%2F2026');
    expect(calls[2].method).toBe('GET');
    expect(result.irn).toBe(irnResult.Irn);
    expect(result.signedQrCode).toBe('signed.qr.jws');
  });

  it('passes the portal’s refusal on with its code', async () => {
    const { p } = provider({ body: APP_TOKEN }, { body: { success: false, message: '2172 : Invalid buyer GSTIN, 2189 : Pin code does not belong to the state' } });
    const error = await refusal(p.generateIrn(session, einvoice));
    expect(error.code).toBe('2172');
    expect(error.message).toBe('Invalid buyer GSTIN');
    expect(error.retryable).toBe(false);
  });

  it('reads error codes the way the portal writes them', () => {
    expect(adaequareError({ message: '2150 : Duplicate IRN' }).code).toBe('2150');
    expect(adaequareError({ message: '2172 : Invalid GSTIN, 2150 : Duplicate IRN' }).code).toBe('2150');
    expect(adaequareError({ message: '3028 : GSTIN is not present in invoice registration portal' })).toMatchObject({ code: '3028', message: 'GSTIN is not present in invoice registration portal' });
    expect(adaequareError({ message: 'Something went wrong' }).code).toBe('GSP');
    expect(adaequareError({}).message).toBe('The GST portal refused the request');
  });

  it('refuses an incomplete e-invoice answer', async () => {
    const { p } = provider({ body: APP_TOKEN }, { body: { success: true, result: { Irn: 'x' } } });
    expect((await refusal(p.generateIrn(session, einvoice))).code).toBe('BAD_RESPONSE');
  });

  it('cancels an IRN with the portal’s reason code', async () => {
    const { p, calls } = provider({ body: APP_TOKEN }, { body: { success: true, result: { Irn: irnResult.Irn, CancelDate: '2026-12-16 11:00:00' } } });
    const result = await p.cancelIrn(session, irnResult.Irn, 'ORDER_CANCELLED', 'Order cancelled by buyer');
    expect(calls[1]).toMatchObject({ url: 'https://gsp.adaequare.com/test/enriched/ei/api/invoice/cancel', method: 'POST', body: { Irn: irnResult.Irn, Cnlrsn: '3', Cnlrem: 'Order cancelled by buyer' } });
    expect(result).toEqual({ irn: irnResult.Irn, cancelledAt: new Date('2026-12-16T11:00:00+05:30') });
  });

  it('looks up a taxpayer', async () => {
    const { p, calls } = provider({ body: APP_TOKEN }, { body: { success: true, result: { ...gstinResult, Gstin: '33GSPTN1882G1Z3', Status: 'CNL', DtDReg: '01/04/2025' } } });
    const details = await p.lookupGstin(session, '33GSPTN1882G1Z3');
    expect(calls[1].url).toBe('https://gsp.adaequare.com/test/enriched/ei/api/master/gstin?gstin=33GSPTN1882G1Z3');
    expect(details).toMatchObject({ gstin: '33GSPTN1882G1Z3', legalName: 'Welsolved Pvt Ltd', tradeName: 'Welsolved', status: 'CANCELLED', registrationType: 'Regular', address: '12, Tower, MG Road', city: 'Bengaluru', stateCode: '29', pincode: '560001' });
    expect(details.cancelledOn).toEqual(new Date('2025-04-01T00:00:00+05:30'));
  });

  it('reports an expired session so it is renewed, and drops SoftDigit’s token', async () => {
    const { p, calls } = provider({ body: APP_TOKEN }, { status: 401 }, { body: APP_TOKEN }, { body: { success: true, result: irnResult } });
    const error = await refusal(p.generateIrn(session, einvoice));
    expect(error).toMatchObject({ code: 'AUTH-1036', retryable: true });
    await p.generateIrn(session, einvoice);
    expect(calls[2].url).toContain('/gsp/authenticate');
  });

  it('treats a session without the API user as expired', async () => {
    const { p } = provider();
    const error = await refusal(p.generateIrn({ gstin: credentials.gstin, token: 't', expiresAt: new Date(Date.now() + 1000) }, einvoice));
    expect(error.code).toBe('AUTH-1036');
  });

  it('tries again later when Adaequare or the network is down', async () => {
    const down = provider({ body: APP_TOKEN }, { status: 503, body: 'Service Unavailable' });
    expect(await refusal(down.p.generateIrn(session, einvoice))).toMatchObject({ code: 'HTTP-503', retryable: true });
    const offline = provider(new Error('ECONNRESET'));
    expect(await refusal(offline.p.generateIrn(session, einvoice))).toMatchObject({ code: 'NETWORK', retryable: true });
  });

  it('refuses standalone e-way bill work plainly until the sandbox confirms it', async () => {
    const { p, calls } = provider();
    expect((await refusal(p.cancelEwayBill(session, '123', 'OTHERS', 'x'))).code).toBe('NOT_SUPPORTED');
    expect((await refusal(p.updateEwayBillTransporter(session, '123', '29AAACW1234K1Z5'))).message).toBe('Changing the transporter is not available through Adaequare yet');
    expect(calls).toHaveLength(0);
  });
});
