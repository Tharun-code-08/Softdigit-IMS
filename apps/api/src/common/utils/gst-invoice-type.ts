import { BadRequestException } from '@nestjs/common';
import { GstInvoiceType } from '@prisma/client';

/**
 * Exports, supplies to SEZ units and developers, and deemed exports (accounting roadmap 2, slice 9.3).
 *
 * Exports and supplies to SEZs are zero-rated (section 16 of the IGST Act): inter-state, so IGST, either paid (and its
 * refund claimed) or, under a letter of undertaking, not paid at all. Deemed exports (section 147) are taxed as usual.
 */

const T = GstInvoiceType;

export const isExport = (t: GstInvoiceType | null | undefined) => t === T.EXPORT_WITH_TAX || t === T.EXPORT_UNDER_LUT;
export const isSez = (t: GstInvoiceType | null | undefined) => t === T.SEZ_WITH_TAX || t === T.SEZ_UNDER_LUT;
/** Exports and SEZ supplies: GSTR-3B 3.1(b), never 3.1(a) or 3.2. */
export const isZeroRated = (t: GstInvoiceType | null | undefined) => isExport(t) || isSez(t);
/** Zero-rated without paying IGST, under a letter of undertaking. */
export const underLut = (t: GstInvoiceType | null | undefined) => t === T.EXPORT_UNDER_LUT || t === T.SEZ_UNDER_LUT;

/** An export's place of supply: 96, other countries, as GSTR-1 and the e-invoice write it. */
export const EXPORT_PLACE_OF_SUPPLY = '96';

export const INVOICE_TYPE_LABEL: Record<GstInvoiceType, string> = {
  REGULAR: 'Regular',
  EXPORT_WITH_TAX: 'Export with IGST',
  EXPORT_UNDER_LUT: 'Export under LUT',
  SEZ_WITH_TAX: 'SEZ supply with IGST',
  SEZ_UNDER_LUT: 'SEZ supply under LUT',
  DEEMED_EXPORT: 'Deemed export',
};

/** What rule 46 has an export or SEZ invoice say about the tax. */
export function invoiceEndorsement(t: GstInvoiceType | null | undefined): string | null {
  if (!isZeroRated(t)) return null;
  const what = isExport(t) ? 'SUPPLY MEANT FOR EXPORT' : 'SUPPLY MEANT FOR SUPPLY TO SEZ UNIT OR SEZ DEVELOPER FOR AUTHORISED OPERATIONS';
  return underLut(t) ? `${what} UNDER BOND OR LETTER OF UNDERTAKING WITHOUT PAYMENT OF INTEGRATED TAX` : `${what} ON PAYMENT OF INTEGRATED TAX`;
}

/** GSTR-1's invoice type for B2B invoices and notes: regular, SEZ with or without payment, deemed export. */
export function gstr1InvoiceType(t: GstInvoiceType | null | undefined): 'R' | 'SEWP' | 'SEWOP' | 'DE' {
  if (t === T.SEZ_WITH_TAX) return 'SEWP';
  if (t === T.SEZ_UNDER_LUT) return 'SEWOP';
  if (t === T.DEEMED_EXPORT) return 'DE';
  return 'R';
}

// ------------------------------------------------------------------------------------------------- financial years

/** The Indian financial year (April to March) a date falls in, as "2026-27". */
export function financialYearOf(date: Date): string {
  const y = date.getUTCFullYear();
  const start = date.getUTCMonth() >= 3 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** A financial year's first and last day; null when it is not written "2026-27". */
export function financialYearRange(fy: string): { from: Date; to: Date } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(fy.trim());
  if (!m || (Number(m[1]) + 1) % 100 !== Number(m[2])) return null;
  const start = Number(m[1]);
  return { from: new Date(Date.UTC(start, 3, 1)), to: new Date(Date.UTC(start + 1, 2, 31)) };
}

// ------------------------------------------------------------------------------------------------- export details

export type ExportDetailsInput = { exportCountry?: string | null; exportPortCode?: string | null; shippingBillNumber?: string | null; shippingBillDate?: string | null };
export type ExportDetails = { exportCountry: string | null; exportPortCode: string | null; shippingBillNumber: string | null; shippingBillDate: Date | null };

const blank = (v: string | null | undefined) => {
  const t = v?.trim() ?? '';
  return t ? t : null;
};

/**
 * An export's details, checked: the country of destination (ISO 3166 code, not India), the port code (6 letters or
 * digits, e.g. INMAA1) and the shipping bill (up to 7 digits, dated on or after the invoice). The port and shipping bill
 * may come later, once customs give them, but the bill's number and date come together.
 */
export function exportDetails(input: ExportDetailsInput, invoiceDate: Date): ExportDetails {
  const exportCountry = blank(input.exportCountry)?.toUpperCase() ?? null;
  const exportPortCode = blank(input.exportPortCode)?.toUpperCase() ?? null;
  const shippingBillNumber = blank(input.shippingBillNumber);
  const date = blank(input.shippingBillDate);
  if (exportCountry && (!/^[A-Z]{2}$/.test(exportCountry) || exportCountry === 'IN')) {
    throw new BadRequestException(`${exportCountry} is not a country of destination: give its two-letter code (US, AE, GB…), not IN`);
  }
  if (exportPortCode && !/^[A-Z0-9]{6}$/.test(exportPortCode)) throw new BadRequestException(`${exportPortCode} is not a port code: it is 6 letters or digits, e.g. INMAA1`);
  if (shippingBillNumber && !/^\d{1,7}$/.test(shippingBillNumber)) throw new BadRequestException(`${shippingBillNumber} is not a shipping bill number: it is up to 7 digits`);
  if (Boolean(shippingBillNumber) !== Boolean(date)) throw new BadRequestException("Give the shipping bill's number and date together");
  let shippingBillDate: Date | null = null;
  if (date) {
    if (!/^\d{4}-\d{2}-\d{2}/.test(date) || Number.isNaN(Date.parse(date.slice(0, 10)))) throw new BadRequestException(`${date} is not a date`);
    shippingBillDate = new Date(`${date.slice(0, 10)}T00:00:00.000Z`);
    if (shippingBillDate < invoiceDate) throw new BadRequestException('The shipping bill is dated before the invoice');
  }
  return { exportCountry, exportPortCode, shippingBillNumber, shippingBillDate };
}
