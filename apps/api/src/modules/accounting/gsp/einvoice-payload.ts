import { Prisma } from '@prisma/client';
import { isValidGstin } from '../../../common/utils/gstin';
import type { RegisterLine } from '../tax/gst-registers';
import { uqcFor } from '../tax/gstr1';
import type { EinvoiceItem, EinvoiceParty, EinvoicePayload } from './gst-portal.provider';

const ZERO = new Prisma.Decimal(0);
const n2 = (v: Prisma.Decimal.Value) => Number(new Prisma.Decimal(v).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP));
const n3 = (v: Prisma.Decimal.Value) => Number(new Prisma.Decimal(v).toDecimalPlaces(3, Prisma.Decimal.ROUND_HALF_UP));
/** DD/MM/YYYY, as the portal writes dates. */
export const portalDate = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;

/** A document line with its discount and cess rate (the cess beyond that rate is per unit). */
export type EinvoiceLine = RegisterLine & { discount?: Prisma.Decimal | null; cessRate?: Prisma.Decimal | null };

export type EinvoiceSource = {
  documentType: 'INVOICE' | 'DEBIT_NOTE' | 'CREDIT_NOTE';
  number: string;
  date: Date;
  seller: { gstin: string; legalName: string | null; tradeName: string | null; address: string | null; location: string | null; pincode: string | null };
  buyer: { gstin: string | null; name: string; street: string | null; city: string | null; pincode: string | null; placeOfSupply: string | null };
  lines: EinvoiceLine[];
  /** The document's total; what it differs from its lines by (at most a rupee) is the rounding. */
  total?: Prisma.Decimal | null;
  /** The invoice a debit or credit note is against, when it names one. */
  preceding?: { number: string; date: Date } | null;
};

const PIN = /^[1-9]\d{5}$/;
/** The IRP's document numbers: up to 16 letters, digits, "/" or "-", not starting with 0, "/" or "-". */
const DOCUMENT_NUMBER = /^[A-Za-z1-9][A-Za-z0-9/-]{0,15}$/;
const TYPE = { INVOICE: 'INV', DEBIT_NOTE: 'DBN', CREDIT_NOTE: 'CRN' } as const;

/**
 * A document as an e-invoice (the NIC schema, version 1.1), or what it lacks: the seller's legal name, address, city or
 * PIN code (from the GST registration), the buyer's GSTIN, address, city or PIN code, and an HSN code on every line.
 * B2B only (the buyer has a GSTIN). Items carry the line's taxable value and taxes; the invoice value is the document's
 * total, and what that differs from the items by is the rounding (more than a rupee means the lines do not add up).
 */
export function buildEinvoicePayload(src: EinvoiceSource): { payload: EinvoicePayload | null; problems: string[] } {
  const problems: string[] = [];
  const s = src.seller;
  const b = src.buyer;
  if (!s.legalName?.trim()) problems.push("The GST registration has no legal name (the seller's on the e-invoice).");
  if (!s.address?.trim()) problems.push('The GST registration has no address.');
  if (!s.location?.trim()) problems.push('The GST registration has no city.');
  if (!PIN.test(s.pincode?.trim() ?? '')) problems.push('The GST registration has no valid PIN code.');
  if (!isValidGstin(b.gstin)) problems.push(`${b.name} has no valid GSTIN; only B2B documents get an e-invoice.`);
  if (!b.street?.trim()) problems.push(`${b.name} has no street address.`);
  if (!b.city?.trim()) problems.push(`${b.name} has no city.`);
  if (!PIN.test(b.pincode?.trim() ?? '')) problems.push(`${b.name} has no valid PIN code.`);
  if (!DOCUMENT_NUMBER.test(src.number)) problems.push(`The document number ${src.number} is not one the portal takes (up to 16 letters, digits, "/" or "-", not starting with 0, "/" or "-").`);
  if (!src.lines.length) problems.push('The document has no lines.');
  const missingHsn = src.lines.filter((l) => !l.hsn).length;
  if (missingHsn) problems.push(`${missingHsn} line${missingHsn === 1 ? ' has' : 's have'} no HSN code.`);
  if (problems.length) return { payload: null, problems };

  const buyerState = b.gstin!.slice(0, 2);
  const seller: EinvoiceParty = { Gstin: s.gstin, LglNm: s.legalName!.trim(), ...(s.tradeName?.trim() ? { TrdNm: s.tradeName.trim() } : {}), Addr1: s.address!.trim().slice(0, 100), Loc: s.location!.trim(), Pin: Number(s.pincode!.trim()), Stcd: s.gstin.slice(0, 2) };
  const buyer = { Gstin: b.gstin!, LglNm: b.name.trim(), Addr1: b.street!.trim().slice(0, 100), Loc: b.city!.trim(), Pin: Number(b.pincode!.trim()), Stcd: buyerState, Pos: b.placeOfSupply ?? buyerState };

  let assessable = ZERO;
  let cgst = ZERO;
  let sgst = ZERO;
  let igst = ZERO;
  let cess = ZERO;
  let itemsTotal = ZERO;
  const items: EinvoiceItem[] = src.lines.map((line, i) => {
    const qty = line.quantity.gt(0) ? line.quantity : new Prisma.Decimal(1);
    const discount = line.discount ?? ZERO;
    // Before tax and discount, from the line's own value (a price typed tax-inclusive would not add up).
    const unitPrice = line.taxable.add(discount).div(qty);
    const cessRate = line.cessRate ?? ZERO;
    const adValoremCess = Prisma.Decimal.min(line.cess, line.taxable.mul(cessRate).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP));
    const total = line.taxable.add(line.cgst).add(line.sgst).add(line.igst).add(line.cess);
    assessable = assessable.add(line.taxable);
    cgst = cgst.add(line.cgst);
    sgst = sgst.add(line.sgst);
    igst = igst.add(line.igst);
    cess = cess.add(line.cess);
    itemsTotal = itemsTotal.add(total);
    const unit = uqcFor(line.uom, line.hsn!);
    return {
      SlNo: String(i + 1),
      PrdDesc: (line.description || line.hsn!).slice(0, 300),
      IsServc: line.hsn!.startsWith('99') ? 'Y' : 'N',
      HsnCd: line.hsn!,
      Qty: n3(qty),
      Unit: unit === 'NA' ? 'OTH' : unit,
      UnitPrice: n3(unitPrice),
      TotAmt: n2(line.taxable.add(discount)),
      Discount: n2(discount),
      AssAmt: n2(line.taxable),
      GstRt: Number(line.rate),
      IgstAmt: n2(line.igst),
      CgstAmt: n2(line.cgst),
      SgstAmt: n2(line.sgst),
      CesRt: Number(cessRate),
      CesAmt: n2(adValoremCess),
      CesNonAdvlAmt: n2(line.cess.sub(adValoremCess)),
      TotItemVal: n2(total),
    };
  });
  const roundOff = src.total ? src.total.sub(itemsTotal) : ZERO;
  if (roundOff.abs().gt(1)) {
    return { payload: null, problems: [`The document's total ${src.total!.toFixed(2)} differs from its lines' ${itemsTotal.toFixed(2)} by more than a rupee.`] };
  }
  const payload: EinvoicePayload = {
    Version: '1.1',
    TranDtls: { TaxSch: 'GST', SupTyp: 'B2B', RegRev: 'N', IgstOnIntra: 'N' },
    DocDtls: { Typ: TYPE[src.documentType], No: src.number, Dt: portalDate(src.date) },
    SellerDtls: seller,
    BuyerDtls: buyer,
    ItemList: items,
    ValDtls: { AssVal: n2(assessable), CgstVal: n2(cgst), SgstVal: n2(sgst), IgstVal: n2(igst), CesVal: n2(cess), Discount: 0, RndOffAmt: n2(roundOff), TotInvVal: n2(itemsTotal.add(roundOff)) },
    ...(src.preceding ? { RefDtls: { PrecDocDtls: [{ InvNo: src.preceding.number, InvDt: portalDate(src.preceding.date) }] } } : {}),
  };
  return { payload, problems: [] };
}
