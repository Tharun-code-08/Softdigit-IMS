import { type GstInvoiceType, Prisma } from '@prisma/client';
import { isExport, isSez } from '../../../common/utils/gst-invoice-type';
import { isValidGstin } from '../../../common/utils/gstin';
import type { RegisterLine } from '../gst/gst-registers';
import { uqcFor } from '../gst/gstr1';
import type { EinvoiceExportDetails, EinvoiceItem, EinvoiceParty, EinvoicePayload, EinvoiceSupplyType } from './gst-portal.provider';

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
  /** Export, SEZ supply or deemed export (slice 9.3b); a note takes its invoice's. Regular when absent. */
  invoiceType?: GstInvoiceType | null;
  /** Exports: the country (ISO code), port and shipping bill, and the currency of an invoice in a foreign one. */
  exportDetails?: { country: string | null; portCode: string | null; shippingBillNumber: string | null; shippingBillDate: Date | null; currency: string | null } | null;
  /** The buyer's registration type as the GST portal last reported it ("SEZ Unit", "Regular"…), when looked up. */
  buyerRegistrationType?: string | null;
};

const SUPPLY_TYPE: Record<GstInvoiceType, EinvoiceSupplyType> = {
  REGULAR: 'B2B',
  EXPORT_WITH_TAX: 'EXPWP',
  EXPORT_UNDER_LUT: 'EXPWOP',
  SEZ_WITH_TAX: 'SEZWP',
  SEZ_UNDER_LUT: 'SEZWOP',
  DEEMED_EXPORT: 'DEXP',
};
/** An export's buyer abroad: no GSTIN here (URP), state and place of supply 96 (other countries), PIN 999999. */
const ABROAD = { Gstin: 'URP', Stcd: '96', Pos: '96', Pin: 999999 } as const;

const PIN = /^[1-9]\d{5}$/;
/** The IRP's document numbers: up to 16 letters, digits, "/" or "-", not starting with 0, "/" or "-". */
const DOCUMENT_NUMBER = /^[A-Za-z1-9][A-Za-z0-9/-]{0,15}$/;
const TYPE = { INVOICE: 'INV', DEBIT_NOTE: 'DBN', CREDIT_NOTE: 'CRN' } as const;
/**
 * The IRP refuses an HSN code shorter than 6 digits from a business whose turnover (AATO) is ₹5 crore or more (error
 * 2311), and that is every business that must e-invoice. 6 or 8 digits.
 */
const EINVOICE_HSN = /^\d{6}(\d{2})?$/;

/**
 * A document as an e-invoice (the NIC schema, version 1.1), or what it lacks: the seller's legal name, address, city or
 * PIN code (from the GST registration), the buyer's GSTIN, address, city or PIN code, and a 6- or 8-digit HSN code on
 * every line.
 * Items carry the line's taxable value and taxes; the invoice value is the document's total, and what that differs from
 * the items by is the rounding (more than a rupee means the lines do not add up).
 *
 * Its supply type follows the invoice's (slice 9.3b): B2B, SEZWP or SEZWOP to an SEZ unit or developer, EXPWP or EXPWOP
 * for an export, DEXP for a deemed export. An export's buyer is abroad, so no GSTIN is needed (it goes as URP, state 96,
 * PIN 999999), only their address and city; its country, and its port and shipping bill once all three are known, go in
 * the export details. When the GST portal has said what the buyer is registered as, an SEZ supply must be to an SEZ and a
 * B2B one must not (the portal refuses both).
 */
export function buildEinvoicePayload(src: EinvoiceSource): { payload: EinvoicePayload | null; problems: string[] } {
  const problems: string[] = [];
  const s = src.seller;
  const b = src.buyer;
  const supplyType = SUPPLY_TYPE[src.invoiceType ?? 'REGULAR'];
  const exported = isExport(src.invoiceType);
  if (!s.legalName?.trim()) problems.push("The GST registration has no legal name (the seller's on the e-invoice).");
  if (!s.address?.trim()) problems.push('The GST registration has no address.');
  if (!s.location?.trim()) problems.push('The GST registration has no city.');
  if (!PIN.test(s.pincode?.trim() ?? '')) problems.push('The GST registration has no valid PIN code.');
  if (!exported && !isValidGstin(b.gstin)) problems.push(`${b.name} has no valid GSTIN; only B2B documents and exports get an e-invoice.`);
  if (!b.street?.trim()) problems.push(`${b.name} has no street address.`);
  if (!b.city?.trim()) problems.push(`${b.name} has no city.`);
  if (!exported && !PIN.test(b.pincode?.trim() ?? '')) problems.push(`${b.name} has no valid PIN code.`);
  if (exported && !src.exportDetails?.country) problems.push('The export names no country of destination.');
  const registeredAs = src.buyerRegistrationType?.toUpperCase() ?? null;
  if (registeredAs && isSez(src.invoiceType) && !registeredAs.includes('SEZ')) {
    problems.push(`${b.name} is registered as ${src.buyerRegistrationType} on the GST portal, not as an SEZ unit or developer, so the portal refuses an SEZ supply to them.`);
  }
  if (registeredAs && supplyType === 'B2B' && registeredAs.includes('SEZ')) {
    problems.push(`${b.name} is an SEZ unit or developer on the GST portal: make the invoice a supply to an SEZ (with or without IGST).`);
  }
  if (!DOCUMENT_NUMBER.test(src.number)) problems.push(`The document number ${src.number} is not one the portal takes (up to 16 letters, digits, "/" or "-", not starting with 0, "/" or "-").`);
  if (!src.lines.length) problems.push('The document has no lines.');
  const missingHsn = src.lines.filter((l) => !l.hsn).length;
  if (missingHsn) problems.push(`${missingHsn} line${missingHsn === 1 ? ' has' : 's have'} no HSN code.`);
  const shortHsn = src.lines.filter((l) => l.hsn && !EINVOICE_HSN.test(l.hsn.trim()));
  if (shortHsn.length) {
    const named = shortHsn.slice(0, 3).map((l) => `${l.description?.trim() || 'a line'} (${l.hsn})`);
    const more = shortHsn.length > 3 ? ` and ${shortHsn.length - 3} more` : '';
    problems.push(
      `The e-invoice portal needs a 6- or 8-digit HSN code on every line (from businesses with turnover of ₹5 crore or more, which is every business that must e-invoice): ${named.join(', ')}${more}. Set the full code on the product.`,
    );
  }
  if (problems.length) return { payload: null, problems };

  const seller: EinvoiceParty = { Gstin: s.gstin, LglNm: s.legalName!.trim(), ...(s.tradeName?.trim() ? { TrdNm: s.tradeName.trim() } : {}), Addr1: s.address!.trim().slice(0, 100), Loc: s.location!.trim(), Pin: Number(s.pincode!.trim()), Stcd: s.gstin.slice(0, 2) };
  const party = { LglNm: b.name.trim(), Addr1: b.street!.trim().slice(0, 100), Loc: b.city!.trim() };
  const buyerState = exported ? ABROAD.Stcd : b.gstin!.slice(0, 2);
  const buyer = exported ? { ...party, ...ABROAD } : { Gstin: b.gstin!, ...party, Pin: Number(b.pincode!.trim()), Stcd: buyerState, Pos: b.placeOfSupply ?? buyerState };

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
      HsnCd: line.hsn!.trim(),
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
  // An export's country and currency always; its shipping bill and port only when all three are known.
  const ship = src.exportDetails;
  const exportDetails: EinvoiceExportDetails | null =
    exported && ship
      ? {
          ...(ship.shippingBillNumber && ship.shippingBillDate && ship.portCode ? { ShipBNo: ship.shippingBillNumber, ShipBDt: portalDate(ship.shippingBillDate), Port: ship.portCode } : {}),
          ...(ship.currency ? { ForCur: ship.currency } : {}),
          ...(ship.country ? { CntCode: ship.country } : {}),
        }
      : null;
  const payload: EinvoicePayload = {
    Version: '1.1',
    // SEZ supplies and exports are inter-state by law; IGST on intra-state supplies does not apply to them.
    TranDtls: { TaxSch: 'GST', SupTyp: supplyType, RegRev: 'N', IgstOnIntra: 'N' },
    DocDtls: { Typ: TYPE[src.documentType], No: src.number, Dt: portalDate(src.date) },
    SellerDtls: seller,
    BuyerDtls: buyer,
    ItemList: items,
    ValDtls: { AssVal: n2(assessable), CgstVal: n2(cgst), SgstVal: n2(sgst), IgstVal: n2(igst), CesVal: n2(cess), Discount: 0, RndOffAmt: n2(roundOff), TotInvVal: n2(itemsTotal.add(roundOff)) },
    ...(src.preceding ? { RefDtls: { PrecDocDtls: [{ InvNo: src.preceding.number, InvDt: portalDate(src.preceding.date) }] } } : {}),
    ...(exportDetails && Object.keys(exportDetails).length ? { ExpDtls: exportDetails } : {}),
  };
  return { payload, problems: [] };
}
