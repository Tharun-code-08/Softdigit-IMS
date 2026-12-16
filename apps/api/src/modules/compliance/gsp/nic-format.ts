import { GspError, type GstinDetails, type GstinStatus } from './gst-portal.provider';

/**
 * What every GSP answers in the GST portal's (NIC's) own shapes: error text, timestamps and taxpayer details. Shared by
 * the provider adapters.
 */

const IST_OFFSET = '+05:30';

/** `NNNN: text` is how the portal writes an error; the number is the portal's own code. */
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

/** "14/09/2023" in Indian time. */
export function parseDmy(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  return m ? new Date(`${m[3]}-${m[2]}-${m[1]}T00:00:00${IST_OFFSET}`) : null;
}

const GSTIN_STATUS: Record<string, GstinStatus> = { ACT: 'ACTIVE', CNL: 'CANCELLED', SUS: 'SUSPENDED', INA: 'INACTIVE' };
const REGISTRATION_TYPE: Record<string, string> = { REG: 'Regular', COM: 'Composition', SEZ: 'SEZ Unit', SEZD: 'SEZ Developer', ISD: 'Input Service Distributor', TDS: 'Tax Deductor', TCS: 'Tax Collector', NRT: 'Non Resident Taxable Person', UNB: 'UN Body' };

/** The e-invoice system's GSTIN details (Gstin, LegalName, TradeName, Addr…, StateCode, TxpType, Status, DtReg, DtDReg). */
export function fromNicGstinDetails(m: Record<string, unknown>, gstin: string): GstinDetails {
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
