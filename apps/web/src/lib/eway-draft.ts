import type { CreateEwayBillPayload, EwayTransportMode } from '@/hooks/use-eway-bills';
import { GST_STATES } from '@/lib/gst-states';
import { localDateString } from '@/lib/local-date';

/**
 * The hand-made e-way bill draft (go-live gate 2): its fields, what is missing before it can be saved,
 * and the payload it saves. The portal needs the sender's GSTIN, PIN code and state and the receiver's
 * PIN code and state, so a draft without them is refused here, with a message per field, rather than
 * saved and refused later.
 */

export type DraftLine = { productName: string; hsnCode: string; quantity: string; unit: string; taxableAmount: string; gstRate: string; total: string; totalEdited?: boolean };
export type EwayDraft = {
  shopId: string;
  documentNumber: string;
  documentDate: string;
  fromName: string;
  fromGstin: string;
  fromAddress: string;
  fromPlace: string;
  fromPincode: string;
  fromStateCode: string;
  toName: string;
  toGstin: string;
  toAddress: string;
  toPlace: string;
  toPincode: string;
  toStateCode: string;
  transportMode: EwayTransportMode;
  transporterName: string;
  vehicleNumber: string;
  distanceKm: string;
  items: DraftLine[];
  remarks: string;
};

export const emptyLine = (): DraftLine => ({ productName: '', hsnCode: '', quantity: '', unit: 'PCS', taxableAmount: '', gstRate: '', total: '' });

export const emptyDraft = (): EwayDraft => ({
  shopId: '',
  documentNumber: '',
  documentDate: localDateString(),
  fromName: '',
  fromGstin: '',
  fromAddress: '',
  fromPlace: '',
  fromPincode: '',
  fromStateCode: '',
  toName: '',
  toGstin: '',
  toAddress: '',
  toPlace: '',
  toPincode: '',
  toStateCode: '',
  transportMode: 'ROAD',
  transporterName: '',
  vehicleNumber: '',
  distanceKm: '',
  items: [emptyLine()],
  remarks: '',
});

/** A GSTIN's shape (the portal checks its check character). */
export const GSTIN_SHAPE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
/** An Indian PIN code: six digits, not starting with 0. */
export const PIN_SHAPE = /^[1-9]\d{5}$/;
/** An HSN or SAC code: 4 to 8 digits. */
export const HSN_SHAPE = /^\d{4,8}$/;

const num = (v: string) => (v.trim() === '' ? NaN : Number(v));
const isBlankLine = (l: DraftLine) => !l.productName.trim() && !l.hsnCode.trim() && !l.quantity.trim() && !l.taxableAmount.trim() && !l.gstRate.trim() && !l.total.trim();

/** A GSTIN's state code (its first two digits), when it is a known state. */
export function stateOfGstin(gstin: string): string | null {
  const code = gstin.trim().slice(0, 2);
  return /^\d{2}$/.test(code) && GST_STATES.some((s) => s.code === code) ? code : null;
}

/** A line's total: its taxable value plus GST, to the paisa; blank until both are entered. */
export function lineTotal(taxableAmount: string, gstRate: string): string {
  const taxable = num(taxableAmount);
  const rate = num(gstRate);
  if (!Number.isFinite(taxable) || !Number.isFinite(rate)) return '';
  return (Math.round(taxable * (1 + rate / 100) * 100) / 100).toFixed(2);
}

export type DraftField = Exclude<keyof EwayDraft, 'items' | 'transportMode' | 'remarks'>;
export type DraftProblems = {
  /** One message per field that stops the draft being saved. */
  fields: Partial<Record<DraftField, string>>;
  /** What is missing on each partly filled line, by its index. */
  lines: Record<number, string[]>;
  /** Everything above as sentences, for the summary. */
  summary: string[];
  /** Not needed to save the draft, but needed before the portal generates it. */
  later: string[];
};

export function draftProblems(d: EwayDraft, opts: { needsShop?: boolean } = {}): DraftProblems {
  const fields: DraftProblems['fields'] = {};
  const lines: DraftProblems['lines'] = {};
  const need = (field: DraftField, message: string) => {
    fields[field] = message;
  };

  if (opts.needsShop && !d.shopId) need('shopId', 'Choose the shop the goods leave from');
  if (!d.documentNumber.trim()) need('documentNumber', 'Enter the document number');
  if (!d.documentDate) need('documentDate', 'Enter the document date');

  if (!d.fromName.trim()) need('fromName', "Enter the sender's name");
  const fromGstin = d.fromGstin.trim().toUpperCase();
  if (!fromGstin) need('fromGstin', "Enter the sender's GSTIN");
  else if (!GSTIN_SHAPE.test(fromGstin)) need('fromGstin', 'The sender GSTIN should be 15 characters, like 29ABCDE1234F1Z5');
  if (!d.fromPincode.trim()) need('fromPincode', "Enter the sender's PIN code");
  else if (!PIN_SHAPE.test(d.fromPincode.trim())) need('fromPincode', 'The sender PIN code should be 6 digits');
  if (!d.fromStateCode) need('fromStateCode', "Choose the sender's state");

  if (!d.toName.trim()) need('toName', "Enter the receiver's name");
  const toGstin = d.toGstin.trim().toUpperCase();
  if (toGstin && toGstin !== 'URP' && !GSTIN_SHAPE.test(toGstin)) need('toGstin', 'The receiver GSTIN should be 15 characters, or leave it empty for an unregistered receiver');
  if (!d.toPincode.trim()) need('toPincode', "Enter the receiver's PIN code");
  else if (!PIN_SHAPE.test(d.toPincode.trim())) need('toPincode', 'The receiver PIN code should be 6 digits');
  if (!d.toStateCode) need('toStateCode', "Choose the receiver's state");

  let complete = 0;
  d.items.forEach((l, i) => {
    if (isBlankLine(l)) return;
    const missing: string[] = [];
    if (!l.productName.trim()) missing.push('product name');
    if (!l.hsnCode.trim()) missing.push('HSN code');
    else if (!HSN_SHAPE.test(l.hsnCode.trim())) missing.push('an HSN code of 4 to 8 digits');
    const qty = num(l.quantity);
    if (!Number.isFinite(qty) || qty <= 0) missing.push('a quantity above zero');
    const taxable = num(l.taxableAmount);
    if (!Number.isFinite(taxable) || taxable <= 0) missing.push('a taxable value above zero');
    const rate = num(l.gstRate);
    if (!Number.isFinite(rate) || rate < 0) missing.push('the GST rate');
    if (missing.length) lines[i] = missing;
    else complete += 1;
  });

  const summary = [
    ...Object.values(fields),
    ...Object.entries(lines).map(([i, missing]) => `Line ${Number(i) + 1} needs ${missing.join(', ')}`),
  ] as string[];
  if (!complete && !Object.keys(lines).length) summary.push('Add at least one line: product, HSN code, quantity, taxable value and GST rate');

  const later: string[] = [];
  if (d.transportMode === 'ROAD' && !d.vehicleNumber.trim()) later.push('a vehicle number');
  const km = num(d.distanceKm);
  if (!Number.isFinite(km) || km <= 0) later.push('the distance');

  return { fields, lines, summary, later };
}

/**
 * A line's GST split: CGST and SGST halves within one state, IGST between states, to the paisa. Unknown
 * until both states are chosen.
 */
export function gstSplit(taxableAmount: number, gstRate: number, fromStateCode: string, toStateCode: string): { cgst: number; sgst: number; igst: number } | null {
  if (!fromStateCode || !toStateCode || !Number.isFinite(taxableAmount) || !Number.isFinite(gstRate)) return null;
  // Taxable rupees times the rate in percent is the tax in paise; toFixed keeps float noise out of the rounding.
  const paise = Math.round(Number((taxableAmount * gstRate).toFixed(6)));
  if (fromStateCode !== toStateCode) return { cgst: 0, sgst: 0, igst: paise / 100 };
  const cgst = Math.floor(paise / 2);
  return { cgst: cgst / 100, sgst: (paise - cgst) / 100, igst: 0 };
}

/**
 * The draft as the API takes it. Blank lines are left out; a line without a total gets taxable plus GST,
 * and each line carries its CGST/SGST or IGST so the bill's tax totals are right.
 */
export function draftPayload(d: EwayDraft): CreateEwayBillPayload {
  const opt = (v: string) => v.trim() || undefined;
  return {
    shopId: d.shopId || undefined,
    documentNumber: d.documentNumber.trim(),
    documentDate: d.documentDate,
    fromName: d.fromName.trim(),
    fromGstin: d.fromGstin.trim().toUpperCase(),
    fromAddress1: opt(d.fromAddress),
    fromPlace: opt(d.fromPlace),
    fromPincode: d.fromPincode.trim(),
    fromStateCode: d.fromStateCode,
    toName: d.toName.trim(),
    toGstin: opt(d.toGstin.toUpperCase()),
    toAddress1: opt(d.toAddress),
    toPlace: opt(d.toPlace),
    toPincode: d.toPincode.trim(),
    toStateCode: d.toStateCode,
    transportMode: d.transportMode,
    transporterName: opt(d.transporterName),
    vehicleNumber: opt(d.vehicleNumber.toUpperCase().replace(/\s/g, '')),
    distanceKm: d.distanceKm.trim() ? Math.round(Number(d.distanceKm)) : undefined,
    items: d.items
      .filter((l) => !isBlankLine(l))
      .map((l) => ({
        productName: l.productName.trim(),
        hsnCode: l.hsnCode.trim(),
        quantity: Number(l.quantity),
        unit: l.unit.trim() || 'PCS',
        taxableAmount: Number(l.taxableAmount),
        gstRate: Number(l.gstRate),
        ...(gstSplit(Number(l.taxableAmount), Number(l.gstRate), d.fromStateCode, d.toStateCode) ?? {}),
        total: Number(l.total.trim() ? l.total : lineTotal(l.taxableAmount, l.gstRate)),
      })),
    remarks: opt(d.remarks),
  };
}
