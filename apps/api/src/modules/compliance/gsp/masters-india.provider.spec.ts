import type { EinvoicePayload, EwayBillPayload, GspSession } from './gst-portal.provider';
import { GspError } from './gst-portal.provider';
import { MASTERS_INDIA, MastersIndiaProvider, parseEwayTimestamp, parseIstTimestamp, portalError, toMastersIndiaEinvoice, toMastersIndiaEwayBill } from './masters-india.provider';

type Call = { url: string; method: string; headers: Record<string, string>; body?: unknown };

/** A provider whose HTTP is a list of canned answers; the calls it made are kept. */
function provider(...answers: Array<{ status?: number; body?: unknown } | Error>) {
  const p = new MastersIndiaProvider();
  p.env = 'sandbox';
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

const session: GspSession = { gstin: '33GSPTN1882G1Z3', token: 'tok', expiresAt: new Date(Date.now() + 3600_000) };

const einvoice: EinvoicePayload = {
  Version: '1.1',
  TranDtls: { TaxSch: 'GST', SupTyp: 'B2B', RegRev: 'N', IgstOnIntra: 'N' },
  DocDtls: { Typ: 'INV', No: 'INV/1', Dt: '14/09/2023' },
  SellerDtls: { Gstin: '33GSPTN1882G1Z3', LglNm: 'Seller Ltd', Addr1: '1 Main Road', Loc: 'Chennai', Pin: 600001, Stcd: '33' },
  BuyerDtls: { Gstin: '27GSPMH1881G1ZH', LglNm: 'Buyer Ltd', TrdNm: 'Buyer', Addr1: '2 Link Road', Loc: 'Mumbai', Pin: 400001, Stcd: '27', Pos: '27' },
  ItemList: [
    { SlNo: '1', PrdDesc: 'Wheat', IsServc: 'N', HsnCd: '1001', Qty: 1, Unit: 'KGS', UnitPrice: 4, TotAmt: 4, Discount: 0, AssAmt: 4, GstRt: 5, IgstAmt: 0.2, CgstAmt: 0, SgstAmt: 0, CesRt: 0, CesAmt: 0, CesNonAdvlAmt: 0, TotItemVal: 4.2 },
  ],
  ValDtls: { AssVal: 4, CgstVal: 0, SgstVal: 0, IgstVal: 0.2, CesVal: 0, Discount: 0, RndOffAmt: 0, TotInvVal: 4.2 },
  RefDtls: { PrecDocDtls: [{ InvNo: 'INV/0', InvDt: '01/09/2023' }] },
};

const eway: EwayBillPayload = {
  supplyType: 'O',
  subSupplyType: '1',
  docType: 'INV',
  docNo: 'INV/1',
  docDate: '14/09/2023',
  fromGstin: '33GSPTN1882G1Z3',
  fromTrdName: 'Seller Ltd',
  fromAddr1: '1 Main Road',
  fromPlace: 'Chennai',
  fromPincode: 600001,
  fromStateCode: 33,
  actFromStateCode: 33,
  toGstin: '27GSPMH1881G1ZH',
  toTrdName: 'Buyer Ltd',
  toAddr1: '2 Link Road',
  toPlace: 'Mumbai',
  toPincode: 400001,
  toStateCode: 27,
  actToStateCode: 27,
  transactionType: 1,
  totalValue: 500,
  cgstValue: 0,
  sgstValue: 0,
  igstValue: 90,
  cessValue: 0,
  cessNonAdvolValue: 0,
  otherValue: 0,
  totInvValue: 590,
  transMode: '1',
  transDistance: 1300,
  vehicleNo: 'TN01AB1234',
  vehicleType: 'R',
  itemList: [{ itemNo: 1, productName: 'Wheat', hsnCode: 1001, quantity: 1, qtyUnit: 'KGS', taxableAmount: 500, sgstRate: 0, cgstRate: 0, igstRate: 18, cessRate: 0, cessNonadvol: 0 }],
};

describe('MastersIndiaProvider', () => {
  it('is named as stored on the registration and starts in the sandbox', () => {
    expect(new MastersIndiaProvider().name).toBe(MASTERS_INDIA);
    expect(new MastersIndiaProvider().env).toBe('sandbox');
  });

  describe('authenticate', () => {
    it('signs in on the e-invoice host and keeps the token for under a day', async () => {
      const { p, calls } = provider({ body: { token: 'abc' } });
      const s = await p.authenticate({ gstin: '33GSPTN1882G1Z3', username: 'u', password: 'p' });
      expect(calls[0]).toMatchObject({ url: 'https://sandb-api.mastersindia.co/api/v1/token-auth/', method: 'POST', body: { username: 'u', password: 'p' } });
      expect(s.token).toBe('abc');
      expect(s.expiresAt.getTime() - Date.now()).toBeLessThan(24 * 3600_000);
      expect(s.expiresAt.getTime() - Date.now()).toBeGreaterThan(22 * 3600_000);
    });

    it('refuses wrong credentials (the portal answers 206 with an error), not retryable', async () => {
      const { p } = provider({ status: 206, body: { error: 'Unable to login with provided credential' } });
      await expect(p.authenticate({ gstin: 'x', username: 'u', password: 'bad' })).rejects.toMatchObject({ code: 'AUTH-1005', retryable: false });
    });

    it('uses the production router when configured', async () => {
      const { p, calls } = provider({ body: { token: 't' } });
      p.env = 'production';
      await p.authenticate({ gstin: 'x', username: 'u', password: 'p' });
      expect(calls[0].url).toBe('https://router.mastersindia.co/api/v1/token-auth/');
    });
  });

  describe('generateIrn', () => {
    const ok = {
      results: { message: { AckNo: 142310015934386, AckDt: '2023-09-14 13:20:56', Irn: 'd812', SignedInvoice: 'jws1', SignedQRCode: 'jws2', Status: 'ACT' }, errorMessage: '', status: 'Success', code: 200 },
    };

    it('sends the invoice in Masters India fields with the JWT header, and reads the IRN', async () => {
      const { p, calls } = provider({ body: ok });
      const r = await p.generateIrn(session, einvoice);
      expect(calls[0].url).toBe('https://sandb-api.mastersindia.co/api/v1/einvoice/');
      expect(calls[0].headers.Authorization).toBe('JWT tok');
      expect(calls[0].body).toMatchObject({
        user_gstin: '33GSPTN1882G1Z3',
        data_source: 'erp',
        document_details: { document_type: 'INV', document_number: 'INV/1', document_date: '14/09/2023' },
        buyer_details: { gstin: '27GSPMH1881G1ZH', place_of_supply: '27', pincode: 400001 },
      });
      expect(r).toEqual({ irn: 'd812', ackNumber: '142310015934386', ackDate: new Date('2023-09-14T13:20:56+05:30'), signedInvoice: 'jws1', signedQrCode: 'jws2' });
    });

    it('turns a refusal (code 204) into a non-retryable portal error with the portal number', async () => {
      const { p } = provider({ body: { results: { message: '', errorMessage: '3038: Seller details Details:Pincode-101301 does not exists', status: 'Failed', code: 204 } } });
      await expect(p.generateIrn(session, einvoice)).rejects.toMatchObject({ code: '3038', message: 'Seller details Details:Pincode-101301 does not exists', retryable: false });
    });

    it('marks network failures, timeouts and 5xx answers retryable', async () => {
      await expect(provider(new Error('boom')).p.generateIrn(session, einvoice)).rejects.toMatchObject({ code: 'NETWORK', retryable: true });
      await expect(provider({ status: 502, body: 'bad gateway' }).p.generateIrn(session, einvoice)).rejects.toMatchObject({ code: 'HTTP-502', retryable: true });
    });

    it('asks to sign in again when the token is refused', async () => {
      await expect(provider({ status: 401, body: {} }).p.generateIrn(session, einvoice)).rejects.toMatchObject({ code: 'AUTH-1036', retryable: true });
    });

    it('refuses an answer with no IRN rather than recording a half e-invoice', async () => {
      const { p } = provider({ body: { results: { message: { AckNo: 1 }, status: 'Success', code: 200 } } });
      await expect(p.generateIrn(session, einvoice)).rejects.toBeInstanceOf(GspError);
    });
  });

  describe('cancelIrn', () => {
    it('sends the reason code and reads the cancel time', async () => {
      const { p, calls } = provider({ body: { results: { message: { Irn: 'd812', CancelDate: '2023-09-14 13:29:00' }, status: 'Success', code: 200 } } });
      const r = await p.cancelIrn(session, 'd812', 'DATA_ENTRY_MISTAKE', 'typo');
      expect(calls[0].url).toBe('https://sandb-api.mastersindia.co/api/v1/cancel-einvoice/');
      expect(calls[0].body).toEqual({ user_gstin: '33GSPTN1882G1Z3', irn: 'd812', cancel_reason: '2', cancel_remarks: 'typo', ewaybill_cancel: '' });
      expect(r).toEqual({ irn: 'd812', cancelledAt: new Date('2023-09-14T13:29:00+05:30') });
    });
  });

  describe('e-way bills', () => {
    it('generates on the e-way host with state names and words, and reads the number and validity', async () => {
      const { p, calls } = provider({ body: { results: { message: { ewayBillNo: 301009218802, ewayBillDate: '15/09/2023 02:36:00 PM', validUpto: '24/09/2023 11:59:00 PM', error: false }, status: 'Success', code: 200 } } });
      const r = await p.generateEwayBill(session, eway);
      expect(calls[0].url).toBe('https://sandb-api.edoc.mastersindia.co/api/v1/ewayBillsGenerate/');
      expect(calls[0].body).toMatchObject({
        userGstin: '33GSPTN1882G1Z3',
        supply_type: 'outward',
        sub_supply_type: 'Supply',
        document_type: 'Tax Invoice',
        state_of_consignor: 'TAMIL NADU',
        state_of_supply: 'MAHARASHTRA',
        transportation_mode: 'Road',
        transportation_distance: '1300',
        vehicle_type: 'Regular',
        itemList: [{ hsn_code: '1001', igst_rate: 18, taxable_amount: 500 }],
      });
      expect(r).toEqual({ ewayBillNo: '301009218802', ewayBillDate: new Date('2023-09-15T14:36:00+05:30'), validUpto: new Date('2023-09-24T23:59:00+05:30') });
    });

    it('reads the e-way bill system refusal shape (message with the number, status No Content)', async () => {
      const { p } = provider({ body: { results: { message: '437: Invalid Supplier ship from State Code for the given pincode.', status: 'No Content', code: 204, nic_code: '437' } } });
      await expect(p.generateEwayBill(session, eway)).rejects.toMatchObject({ code: '437', retryable: false });
    });

    it('cancels with the reason in words', async () => {
      const { p, calls } = provider({ body: { results: { message: { ewayBillNo: '301009218802', cancelDate: '15/09/2023 02:40:00 PM', error: false }, status: 'Success', code: 200 } } });
      const r = await p.cancelEwayBill(session, '301009218802', 'ORDER_CANCELLED', 'customer cancelled');
      expect(calls[0].url).toBe('https://sandb-api.edoc.mastersindia.co/api/v1/ewayBillCancel/');
      expect(calls[0].body).toMatchObject({ userGstin: '33GSPTN1882G1Z3', eway_bill_number: 301009218802, reason_of_cancel: 'Order Cancelled', data_source: 'erp' });
      expect(r.cancelledAt).toEqual(new Date('2023-09-15T14:40:00+05:30'));
    });

    it('updates Part B with the vehicle, place, state name and reason words', async () => {
      const { p, calls } = provider({ body: { results: { message: { vehUpdDate: '15/09/2023 02:45:00 PM', validUpto: '24/09/2023 11:59:00 PM', error: false }, status: 'Success', code: 200 } } });
      const r = await p.updateEwayBillVehicle(session, '321009218808', { vehicleNo: 'KA01AB1234', fromPlace: 'Noida', fromState: 9, reasonCode: '1', reasonRem: 'tyre', transMode: '1' });
      expect(calls[0].url).toBe('https://sandb-api.edoc.mastersindia.co/api/v1/updateVehicleNumber/');
      expect(calls[0].body).toMatchObject({ userGstin: '33GSPTN1882G1Z3', eway_bill_number: 321009218808, vehicle_number: 'KA01AB1234', state_of_consignor: 'UTTAR PRADESH', reason_code_for_vehicle_updation: 'Due to Break Down', mode_of_transport: 1 });
      expect(r).toEqual({ ewayBillNo: '321009218808', validUpto: new Date('2023-09-24T23:59:00+05:30'), updatedAt: new Date('2023-09-15T14:45:00+05:30') });
    });

    it('extends the validity and returns the new date', async () => {
      const { p, calls } = provider({ body: { results: { message: { ewayBillNo: '331009219156', updatedDate: '20/09/2023 07:07:00 PM', validUpto: '21/09/2023 11:59:00 PM', error: false }, status: 'Success', code: 200 } } });
      const r = await p.extendEwayBill(session, '331009219156', { fromPlace: 'Dehradun', fromState: 5, fromPincode: 248001, remainingDistance: 20, transMode: '5', extnRsnCode: '1', extnRemarks: 'Flood', consignmentStatus: 'T', transitType: 'W' });
      expect(calls[0].url).toBe('https://sandb-api.edoc.mastersindia.co/api/v1/ewayBillValidityExtend/');
      expect(calls[0].body).toMatchObject({ eway_bill_number: 331009219156, state_of_consignor: 'UTTARAKHAND', extend_validity_reason: 'Natural Calamity', consignment_status: 'T', transit_type: 'W', from_pincode: 248001 });
      expect(r.validUpto).toEqual(new Date('2023-09-21T23:59:00+05:30'));
    });

    it('hands the e-way bill to another transporter', async () => {
      const { p, calls } = provider({ body: { results: { message: { ewayBillNo: '321009218808', transporterId: '27GSPMH1881G1ZH', transUpdateDate: '15/09/2023 03:05:00 PM', error: false }, status: 'Success', code: 200 } } });
      const r = await p.updateEwayBillTransporter(session, '321009218808', '27GSPMH1881G1ZH');
      expect(calls[0].url).toBe('https://sandb-api.edoc.mastersindia.co/api/v1/transporterIdUpdate/');
      expect(calls[0].body).toMatchObject({ eway_bill_number: 321009218808, transporter_id: '27GSPMH1881G1ZH' });
      expect(r).toEqual({ ewayBillNo: '321009218808', transporterId: '27GSPMH1881G1ZH', updatedAt: new Date('2023-09-15T15:05:00+05:30') });
    });

    it('reads a refusal on Part B like any other', async () => {
      const { p } = provider({ body: { results: { message: '362: Transporter document date cannot be earlier than the invoice date', status: 'No Content', code: 204, nic_code: '362' } } });
      await expect(p.updateEwayBillVehicle(session, '1', { fromPlace: 'X', fromState: 9, reasonCode: '3', reasonRem: '', transMode: '1' })).rejects.toMatchObject({ code: '362', retryable: false });
    });
  });

  describe('lookupGstin', () => {
    it('queries with both GSTINs and maps the taxpayer', async () => {
      const { p, calls } = provider({
        body: { results: { message: { Gstin: '27GSPMH1881G1ZH', LegalName: 'Buyer Ltd', TradeName: null, AddrBno: '2', AddrSt: 'Link Road', AddrLoc: 'Mumbai', StateCode: 27, AddrPncd: 400001, TxpType: 'REG', Status: 'ACT', DtReg: '01/07/2017', DtDReg: null }, status: 'Success', code: 200 } },
      });
      const d = await p.lookupGstin(session, '27GSPMH1881G1ZH');
      expect(calls[0].url).toBe('https://sandb-api.mastersindia.co/api/v1/get-gstin-details/?user_gstin=33GSPTN1882G1Z3&gstin=27GSPMH1881G1ZH');
      expect(calls[0].method).toBe('GET');
      expect(d).toMatchObject({ gstin: '27GSPMH1881G1ZH', legalName: 'Buyer Ltd', tradeName: null, status: 'ACTIVE', registrationType: 'Regular', address: '2, Link Road', city: 'Mumbai', stateCode: '27', pincode: '400001', cancelledOn: null });
      expect(d.registeredOn).toEqual(new Date('2017-07-01T00:00:00+05:30'));
    });
  });

  describe('helpers', () => {
    it('reads portal error numbers and keeps the text', () => {
      expect(portalError('2143: Invoice does not belongs to the user GSTIN')).toMatchObject({ code: '2143', message: 'Invoice does not belongs to the user GSTIN' });
      expect(portalError('Something else', 'GSP-204')).toMatchObject({ code: 'GSP-204', message: 'Something else' });
    });

    it('reads both timestamp styles in Indian time', () => {
      expect(parseIstTimestamp('2023-09-14 13:20:56')).toEqual(new Date('2023-09-14T07:50:56Z'));
      expect(parseEwayTimestamp('15/09/2023 12:05:00 AM')).toEqual(new Date('2023-09-14T18:35:00Z'));
      expect(parseEwayTimestamp('15/09/2023 12:05:00 PM')).toEqual(new Date('2023-09-15T06:35:00Z'));
      expect(parseEwayTimestamp('nonsense')).toBeNull();
    });

    it('leaves out export and reference blocks an invoice does not have', () => {
      const plain = toMastersIndiaEinvoice('33GSPTN1882G1Z3', { ...einvoice, RefDtls: undefined });
      expect(plain).not.toHaveProperty('export_details');
      expect(plain).not.toHaveProperty('reference_details');
      expect(toMastersIndiaEwayBill('33GSPTN1882G1Z3', { ...eway, vehicleNo: undefined, vehicleType: undefined })).toMatchObject({ vehicle_number: '', vehicle_type: '' });
    });
  });
});
