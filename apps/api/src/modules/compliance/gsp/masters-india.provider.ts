import { Injectable } from '@nestjs/common';
import { GST_STATES } from '../../../common/utils/gst-states';
import {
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
  type GstinStatus,
  type GstPortalProvider,
  type IrnCancelReason,
  type IrnResult,
} from './gst-portal.provider';

/**
 * Masters India, a licensed GST Suvidha Provider (docs.mastersindia.co). One user name and password per GSTIN sign in
 * (POST /api/v1/token-auth/); the token lasts 24 hours and goes in `Authorization: JWT <token>`. E-invoices and
 * e-way bills are separate products with their own sandbox hosts; production is one router for both.
 *
 * Masters India takes its own snake_case schema, not NIC's, so the payloads this app builds (NIC's field names) are
 * mapped here. What the sandbox has not yet confirmed is marked "verify".
 */
export const MASTERS_INDIA = 'MASTERS_INDIA';

type Environment = 'sandbox' | 'production';
const HOSTS: Record<Environment, { einvoice: string; eway: string }> = {
  sandbox: { einvoice: 'https://sandb-api.mastersindia.co', eway: 'https://sandb-api.edoc.mastersindia.co' },
  production: { einvoice: 'https://router.mastersindia.co', eway: 'https://router.mastersindia.co' },
};
/** The token lasts 24 hours; sessions are renewed an hour early. */
const TOKEN_MS = 23 * 60 * 60 * 1000;
const TIMEOUT_MS = 30_000;
const IST_OFFSET = '+05:30';

type Product = 'einvoice' | 'eway';
type Fetch = (input: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ status: number; text(): Promise<string> }>;

/** `NNNN: text` is how both products write a portal error; the number is the portal's own code. */
export function portalError(message: string, fallbackCode = 'GSP'): GspError {
  const m = /^\s*(\d{1,5})\s*:\s*(.*)$/s.exec(message);
  return m ? new GspError(m[1], m[2].trim() || message) : new GspError(fallbackCode, message.trim() || 'The GST portal refused the request');
}

/** "2023-09-14 13:20:56" (e-invoice) in Indian time. */
export function parseIstTimestamp(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const d = new Date(`${value.trim().replace(' ', 'T')}${IST_OFFSET}`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "15/09/2023 02:36:00 PM" (e-way bill) in Indian time. */
export function parseEwayTimestamp(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const m = /^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{1,2}):(\d{2}):(\d{2})\s*([AP]M)?$/i.exec(value.trim());
  if (!m) return null;
  let hour = Number(m[4]);
  const meridiem = m[7]?.toUpperCase();
  if (meridiem === 'PM' && hour < 12) hour += 12;
  if (meridiem === 'AM' && hour === 12) hour = 0;
  const d = new Date(`${m[3]}-${m[2]}-${m[1]}T${String(hour).padStart(2, '0')}:${m[5]}:${m[6]}${IST_OFFSET}`);
  return Number.isNaN(d.getTime()) ? null : d;
}

// --- e-invoice mapping (NIC schema 1.1 -> Masters India) ---

type Party = EinvoicePayload['SellerDtls'];
const party = (p: Party) => ({ gstin: p.Gstin, legal_name: p.LglNm, ...(p.TrdNm ? { trade_name: p.TrdNm } : {}), address1: p.Addr1, location: p.Loc, pincode: p.Pin, state_code: p.Stcd });

export function toMastersIndiaEinvoice(userGstin: string, p: EinvoicePayload): Record<string, unknown> {
  return {
    user_gstin: userGstin,
    data_source: 'erp',
    transaction_details: { supply_type: p.TranDtls.SupTyp, charge_type: p.TranDtls.RegRev, igst_on_intra: p.TranDtls.IgstOnIntra, ecommerce_gstin: '' },
    document_details: { document_type: p.DocDtls.Typ, document_number: p.DocDtls.No, document_date: p.DocDtls.Dt },
    seller_details: party(p.SellerDtls),
    buyer_details: { ...party(p.BuyerDtls), place_of_supply: p.BuyerDtls.Pos },
    ...(p.ExpDtls
      ? {
          export_details: {
            ...(p.ExpDtls.ShipBNo ? { ship_bill_number: p.ExpDtls.ShipBNo } : {}),
            ...(p.ExpDtls.ShipBDt ? { ship_bill_date: p.ExpDtls.ShipBDt } : {}),
            ...(p.ExpDtls.Port ? { port_code: p.ExpDtls.Port } : {}),
            ...(p.ExpDtls.RefClm ? { refund_claim: p.ExpDtls.RefClm } : {}),
            ...(p.ExpDtls.ForCur ? { foreign_currency: p.ExpDtls.ForCur } : {}),
            ...(p.ExpDtls.CntCode ? { country_code: p.ExpDtls.CntCode } : {}),
          },
        }
      : {}),
    ...(p.RefDtls ? { reference_details: { preceding_document_details: p.RefDtls.PrecDocDtls.map((d) => ({ reference_of_original_invoice: d.InvNo, preceding_invoice_date: d.InvDt })) } } : {}),
    value_details: {
      total_assessable_value: p.ValDtls.AssVal,
      total_cgst_value: p.ValDtls.CgstVal,
      total_sgst_value: p.ValDtls.SgstVal,
      total_igst_value: p.ValDtls.IgstVal,
      total_cess_value: p.ValDtls.CesVal,
      total_discount: p.ValDtls.Discount,
      round_off_amount: p.ValDtls.RndOffAmt,
      total_invoice_value: p.ValDtls.TotInvVal,
    },
    item_list: p.ItemList.map((i) => ({
      item_serial_number: i.SlNo,
      product_description: i.PrdDesc,
      is_service: i.IsServc,
      hsn_code: i.HsnCd,
      quantity: i.Qty,
      unit: i.Unit,
      unit_price: i.UnitPrice,
      total_amount: i.TotAmt,
      discount: i.Discount,
      assessable_value: i.AssAmt,
      gst_rate: i.GstRt,
      igst_amount: i.IgstAmt,
      cgst_amount: i.CgstAmt,
      sgst_amount: i.SgstAmt,
      cess_rate: i.CesRt,
      cess_amount: i.CesAmt,
      cess_nonadvol_amount: i.CesNonAdvlAmt,
      total_item_value: i.TotItemVal,
    })),
  };
}

// --- e-way bill mapping (e-way bill system codes -> Masters India's words; verify each against the sandbox) ---

const stateName = (code: number) => GST_STATES.find((s) => Number(s.code) === code)?.name.toUpperCase() ?? String(code).padStart(2, '0');
const EWB_SUPPLY: Record<EwayBillPayload['supplyType'], string> = { O: 'outward', I: 'inward' };
const EWB_SUB_SUPPLY: Record<string, string> = {
  '1': 'Supply',
  '2': 'Import',
  '3': 'Export',
  '4': 'Job Work',
  '5': 'For Own Use',
  '7': 'Sales Return',
  '8': 'Others',
  '9': 'SKD/CKD',
  '10': 'Line Sales',
  '11': 'Recipient Not Known',
  '12': 'Exhibition or Fairs',
};
const EWB_DOC: Record<EwayBillPayload['docType'], string> = { INV: 'Tax Invoice', BIL: 'Bill of Supply', CHL: 'Delivery Challan', CNT: 'Credit Note', BOE: 'Bill of Entry', OTH: 'Others' };
const EWB_MODE: Record<EwayBillPayload['transMode'], string> = { '1': 'Road', '2': 'Rail', '3': 'Air', '4': 'Ship' };
const EWB_VEHICLE: Record<'R' | 'O', string> = { R: 'Regular', O: 'Over Dimensional Cargo' };
/** Why the vehicle changed, as the e-way bill system words it (verify against the sandbox). */
const EWB_VEHICLE_REASON_TEXT: Record<string, string> = { '1': 'Due to Break Down', '2': 'Due to Transhipment', '3': 'Others (Pls. Specify)', '4': 'First Time' };
/** Why the validity is extended (verify against the sandbox). */
const EWB_EXTENSION_REASON_TEXT: Record<string, string> = { '1': 'Natural Calamity', '2': 'Law and Order Situation', '4': 'Transshipment', '5': 'Accident', '99': 'Others' };
const EWB_CANCEL: Record<string, string> = { '1': 'Duplicate', '2': 'Order Cancelled', '3': 'Data Entry mistake', '4': 'Others' };

export function toMastersIndiaEwayBill(userGstin: string, p: EwayBillPayload): Record<string, unknown> {
  return {
    userGstin,
    supply_type: EWB_SUPPLY[p.supplyType],
    sub_supply_type: EWB_SUB_SUPPLY[p.subSupplyType] ?? p.subSupplyType,
    sub_supply_description: p.subSupplyDesc ?? '',
    document_type: EWB_DOC[p.docType],
    document_number: p.docNo,
    document_date: p.docDate,
    gstin_of_consignor: p.fromGstin,
    legal_name_of_consignor: p.fromTrdName,
    address1_of_consignor: p.fromAddr1,
    address2_of_consignor: p.fromAddr2 ?? '',
    place_of_consignor: p.fromPlace,
    pincode_of_consignor: p.fromPincode,
    state_of_consignor: stateName(p.fromStateCode),
    actual_from_state_name: stateName(p.actFromStateCode),
    gstin_of_consignee: p.toGstin,
    legal_name_of_consignee: p.toTrdName,
    address1_of_consignee: p.toAddr1,
    address2_of_consignee: p.toAddr2 ?? '',
    place_of_consignee: p.toPlace,
    pincode_of_consignee: p.toPincode,
    state_of_supply: stateName(p.toStateCode),
    actual_to_state_name: stateName(p.actToStateCode),
    transaction_type: p.transactionType,
    other_value: p.otherValue,
    total_invoice_value: p.totInvValue,
    taxable_amount: p.totalValue,
    cgst_amount: p.cgstValue,
    sgst_amount: p.sgstValue,
    igst_amount: p.igstValue,
    cess_amount: p.cessValue,
    cess_nonadvol_value: p.cessNonAdvolValue,
    transporter_id: p.transporterId ?? '',
    transporter_name: p.transporterName ?? '',
    transporter_document_number: p.transDocNo ?? '',
    transporter_document_date: p.transDocDate ?? '',
    transportation_mode: EWB_MODE[p.transMode],
    transportation_distance: String(p.transDistance),
    vehicle_number: p.vehicleNo ?? '',
    vehicle_type: p.vehicleType ? EWB_VEHICLE[p.vehicleType] : '',
    generate_status: 1,
    data_source: 'erp',
    auto_print: 'N',
    itemList: p.itemList.map((i) => ({
      product_name: i.productName,
      product_description: i.productDesc ?? i.productName,
      hsn_code: String(i.hsnCode),
      quantity: i.quantity,
      unit_of_product: i.qtyUnit,
      cgst_rate: i.cgstRate,
      sgst_rate: i.sgstRate,
      igst_rate: i.igstRate,
      cess_rate: i.cessRate,
      cessNonAdvol: i.cessNonadvol,
      taxable_amount: i.taxableAmount,
    })),
  };
}

const GSTIN_STATUS: Record<string, GstinStatus> = { ACT: 'ACTIVE', CNL: 'CANCELLED', SUS: 'SUSPENDED', INA: 'INACTIVE' };
const REGISTRATION_TYPE: Record<string, string> = { REG: 'Regular', COM: 'Composition', SEZ: 'SEZ Unit', SEZD: 'SEZ Developer', ISD: 'Input Service Distributor', TDS: 'Tax Deductor', TCS: 'Tax Collector', NRT: 'Non Resident Taxable Person', UNB: 'UN Body' };

@Injectable()
export class MastersIndiaProvider implements GstPortalProvider {
  readonly name = MASTERS_INDIA;

  /** Sandbox unless MASTERSINDIA_ENV=production. Plain fields, not constructor arguments, so Nest can build it; tests replace them. */
  env: Environment = process.env.MASTERSINDIA_ENV === 'production' ? 'production' : 'sandbox';
  http: Fetch = (url, init) => fetch(url, init);

  private url(product: Product, path: string): string {
    return `${HOSTS[this.env][product]}${path}`;
  }

  /** One call; network failures, timeouts and 5xx answers are retryable, a refused document is not. */
  private async call(product: Product, path: string, init: { method: 'GET' | 'POST'; session?: GspSession; body?: unknown; query?: Record<string, string> }): Promise<unknown> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (init.body !== undefined) headers['Content-Type'] = 'application/json';
    if (init.session) headers.Authorization = `JWT ${init.session.token}`;
    const query = init.query ? `?${new URLSearchParams(init.query).toString()}` : '';
    let status: number;
    let text: string;
    try {
      const res = await this.http(this.url(product, path) + query, {
        method: init.method,
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      status = res.status;
      text = await res.text();
    } catch (error) {
      throw new GspError('NETWORK', `Masters India could not be reached: ${(error as Error).message}`, true);
    }
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (status === 401 || status === 403) throw new GspError('AUTH-1036', 'The session has expired', true);
    if (status >= 500 || status === 429) throw new GspError(`HTTP-${status}`, `Masters India answered ${status}`, true);
    return json ?? { _raw: text, _status: status };
  }

  /** Both products wrap an answer as `results: { message, errorMessage?, status, code }`; a refusal is code 204. */
  private results(body: unknown): { message: unknown; code: number } {
    const results = (body as { results?: { message?: unknown; errorMessage?: string; status?: string; code?: number } } | null)?.results;
    if (!results || typeof results.code !== 'number') throw new GspError('BAD_RESPONSE', 'Masters India sent an answer this app does not understand', true);
    if (results.code === 200) return { message: results.message, code: 200 };
    const text = results.errorMessage || (typeof results.message === 'string' ? results.message : '') || 'The GST portal refused the request';
    throw portalError(text, `GSP-${results.code}`);
  }

  async authenticate(credentials: GspCredentials): Promise<GspSession> {
    const body = await this.call('einvoice', '/api/v1/token-auth/', { method: 'POST', body: { username: credentials.username, password: credentials.password } });
    const token = (body as { token?: unknown } | null)?.token;
    if (typeof token === 'string' && token) return { gstin: credentials.gstin, token, expiresAt: new Date(Date.now() + TOKEN_MS) };
    const error = (body as { error?: unknown } | null)?.error;
    throw new GspError('AUTH-1005', typeof error === 'string' && error ? error : 'Invalid user name or password');
  }

  async generateIrn(session: GspSession, payload: EinvoicePayload): Promise<IrnResult> {
    const { message } = this.results(await this.call('einvoice', '/api/v1/einvoice/', { method: 'POST', session, body: toMastersIndiaEinvoice(session.gstin, payload) }));
    const m = message as { Irn?: string; AckNo?: number | string; AckDt?: string; SignedInvoice?: string; SignedQRCode?: string };
    const ackDate = parseIstTimestamp(m.AckDt);
    if (!m.Irn || m.AckNo === undefined || !ackDate || !m.SignedInvoice || !m.SignedQRCode) throw new GspError('BAD_RESPONSE', 'Masters India returned an incomplete e-invoice');
    return { irn: m.Irn, ackNumber: String(m.AckNo), ackDate, signedInvoice: m.SignedInvoice, signedQrCode: m.SignedQRCode };
  }

  async cancelIrn(session: GspSession, irn: string, reason: IrnCancelReason, remark: string): Promise<{ irn: string; cancelledAt: Date }> {
    const codes = { DUPLICATE: '1', DATA_ENTRY_MISTAKE: '2', ORDER_CANCELLED: '3', OTHERS: '4' } as const;
    const { message } = this.results(
      await this.call('einvoice', '/api/v1/cancel-einvoice/', { method: 'POST', session, body: { user_gstin: session.gstin, irn, cancel_reason: codes[reason], cancel_remarks: remark, ewaybill_cancel: '' } }),
    );
    const m = message as { Irn?: string; CancelDate?: string };
    return { irn: m.Irn ?? irn, cancelledAt: parseIstTimestamp(m.CancelDate) ?? new Date() };
  }

  async generateEwayBill(session: GspSession, payload: EwayBillPayload): Promise<EwayBillResult> {
    const { message } = this.results(await this.call('eway', '/api/v1/ewayBillsGenerate/', { method: 'POST', session, body: toMastersIndiaEwayBill(session.gstin, payload) }));
    const m = message as { ewayBillNo?: number | string; ewayBillDate?: string; validUpto?: string };
    const date = parseEwayTimestamp(m.ewayBillDate);
    if (m.ewayBillNo === undefined || !date) throw new GspError('BAD_RESPONSE', 'Masters India returned an incomplete e-way bill');
    return { ewayBillNo: String(m.ewayBillNo), ewayBillDate: date, validUpto: parseEwayTimestamp(m.validUpto) };
  }

  async cancelEwayBill(session: GspSession, ewayBillNo: string, reason: EwbCancelReason, remark: string): Promise<{ ewayBillNo: string; cancelledAt: Date }> {
    const codes = { DUPLICATE: '1', ORDER_CANCELLED: '2', DATA_ENTRY_MISTAKE: '3', OTHERS: '4' } as const;
    const { message } = this.results(
      await this.call('eway', '/api/v1/ewayBillCancel/', { method: 'POST', session, body: { userGstin: session.gstin, eway_bill_number: Number(ewayBillNo), reason_of_cancel: EWB_CANCEL[codes[reason]], cancel_remark: remark, data_source: 'erp' } }),
    );
    const m = message as { ewayBillNo?: number | string; cancelDate?: string };
    return { ewayBillNo: String(m.ewayBillNo ?? ewayBillNo), cancelledAt: parseEwayTimestamp(m.cancelDate) ?? new Date() };
  }

  async updateEwayBillVehicle(session: GspSession, ewayBillNo: string, update: EwayVehicleUpdate): Promise<{ ewayBillNo: string; validUpto: Date | null; updatedAt: Date }> {
    const { message } = this.results(
      await this.call('eway', '/api/v1/updateVehicleNumber/', {
        method: 'POST',
        session,
        body: {
          userGstin: session.gstin,
          eway_bill_number: Number(ewayBillNo),
          vehicle_number: update.vehicleNo ?? '',
          vehicle_type: 'r',
          place_of_consignor: update.fromPlace,
          state_of_consignor: stateName(update.fromState),
          reason_code_for_vehicle_updation: EWB_VEHICLE_REASON_TEXT[update.reasonCode] ?? update.reasonCode,
          reason_for_vehicle_updation: update.reasonRem,
          transporter_document_number: update.transDocNo ?? '',
          transporter_document_date: update.transDocDate ?? '',
          mode_of_transport: Number(update.transMode),
          data_source: 'erp',
        },
      }),
    );
    const m = message as { vehUpdDate?: string; validUpto?: string };
    return { ewayBillNo, validUpto: parseEwayTimestamp(m.validUpto), updatedAt: parseEwayTimestamp(m.vehUpdDate) ?? new Date() };
  }

  async extendEwayBill(session: GspSession, ewayBillNo: string, extension: EwayExtension): Promise<{ ewayBillNo: string; validUpto: Date; updatedAt: Date }> {
    const { message } = this.results(
      await this.call('eway', '/api/v1/ewayBillValidityExtend/', {
        method: 'POST',
        session,
        body: {
          userGstin: session.gstin,
          eway_bill_number: Number(ewayBillNo),
          vehicle_number: extension.vehicleNo ?? '',
          place_of_consignor: extension.fromPlace,
          state_of_consignor: stateName(extension.fromState),
          remaining_distance: extension.remainingDistance,
          transporter_document_number: extension.transDocNo ?? '',
          transporter_document_date: extension.transDocDate ?? '',
          mode_of_transport: extension.transMode,
          extend_validity_reason: EWB_EXTENSION_REASON_TEXT[extension.extnRsnCode] ?? extension.extnRsnCode,
          extend_remarks: extension.extnRemarks,
          consignment_status: extension.consignmentStatus,
          from_pincode: extension.fromPincode,
          ...(extension.transitType ? { transit_type: extension.transitType } : {}),
          address_line1: extension.fromPlace,
        },
      }),
    );
    const m = message as { updatedDate?: string; validUpto?: string };
    const validUpto = parseEwayTimestamp(m.validUpto);
    if (!validUpto) throw new GspError('BAD_RESPONSE', 'Masters India returned no new validity for the e-way bill');
    return { ewayBillNo, validUpto, updatedAt: parseEwayTimestamp(m.updatedDate) ?? new Date() };
  }

  async updateEwayBillTransporter(session: GspSession, ewayBillNo: string, transporterId: string): Promise<{ ewayBillNo: string; transporterId: string; updatedAt: Date }> {
    const { message } = this.results(
      await this.call('eway', '/api/v1/transporterIdUpdate/', { method: 'POST', session, body: { userGstin: session.gstin, eway_bill_number: Number(ewayBillNo), transporter_id: transporterId, transporter_name: '' } }),
    );
    const m = message as { transporterId?: string; transUpdateDate?: string };
    return { ewayBillNo, transporterId: m.transporterId ?? transporterId, updatedAt: parseEwayTimestamp(m.transUpdateDate) ?? new Date() };
  }

  async lookupGstin(session: GspSession, gstin: string): Promise<GstinDetails> {
    const { message } = this.results(await this.call('einvoice', '/api/v1/get-gstin-details/', { method: 'GET', session, query: { user_gstin: session.gstin, gstin } }));
    const m = message as Record<string, unknown>;
    const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : '');
    const address = [m.AddrBno, m.AddrFlno, m.AddrBnm, m.AddrSt].map(text).filter(Boolean).join(', ');
    const code = String(m.Status ?? '');
    return {
      gstin: text(m.Gstin) || gstin,
      legalName: text(m.LegalName),
      tradeName: text(m.TradeName) || null,
      status: GSTIN_STATUS[code] ?? 'INACTIVE',
      registrationType: REGISTRATION_TYPE[String(m.TxpType ?? '')] ?? text(m.TxpType),
      constitution: '',
      address,
      city: text(m.AddrLoc),
      stateCode: m.StateCode === undefined || m.StateCode === null ? gstin.slice(0, 2) : String(m.StateCode).padStart(2, '0'),
      pincode: m.AddrPncd === undefined || m.AddrPncd === null ? '' : String(m.AddrPncd),
      registeredOn: parseDmy(m.DtReg),
      cancelledOn: parseDmy(m.DtDReg),
    };
  }
}

function parseDmy(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  return m ? new Date(`${m[3]}-${m[2]}-${m[1]}T00:00:00${IST_OFFSET}`) : null;
}
