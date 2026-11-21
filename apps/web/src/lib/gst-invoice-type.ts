/** Exports, supplies to SEZ units and developers, and deemed exports (accounting roadmap 2, slice 9.3). */

export type GstInvoiceType = 'REGULAR' | 'EXPORT_WITH_TAX' | 'EXPORT_UNDER_LUT' | 'SEZ_WITH_TAX' | 'SEZ_UNDER_LUT' | 'DEEMED_EXPORT';

export const INVOICE_TYPES: { value: GstInvoiceType; label: string; hint: string }[] = [
  { value: 'REGULAR', label: 'Regular sale', hint: 'CGST and SGST, or IGST, by the place of supply.' },
  { value: 'EXPORT_WITH_TAX', label: 'Export with IGST', hint: 'Supplied outside India (place of supply 96). IGST is charged, and its refund claimed.' },
  { value: 'EXPORT_UNDER_LUT', label: 'Export under LUT', hint: "Supplied outside India without IGST, under the GSTIN's letter of undertaking for the year (GST setup)." },
  { value: 'SEZ_WITH_TAX', label: 'Supply to an SEZ with IGST', hint: "IGST, even in the shop's own state. The customer needs the SEZ unit's GSTIN." },
  { value: 'SEZ_UNDER_LUT', label: 'Supply to an SEZ under LUT', hint: "No IGST, under the GSTIN's letter of undertaking for the year. The customer needs the SEZ unit's GSTIN." },
  { value: 'DEEMED_EXPORT', label: 'Deemed export', hint: 'Taxed as usual (e.g. to an EOU or against an advance authorisation). The customer needs a GSTIN.' },
];

export const invoiceTypeLabel = (t: GstInvoiceType | null | undefined) => INVOICE_TYPES.find((x) => x.value === t)?.label ?? 'Regular sale';
export const isExport = (t: GstInvoiceType | null | undefined) => t === 'EXPORT_WITH_TAX' || t === 'EXPORT_UNDER_LUT';
export const isSez = (t: GstInvoiceType | null | undefined) => t === 'SEZ_WITH_TAX' || t === 'SEZ_UNDER_LUT';
export const underLut = (t: GstInvoiceType | null | undefined) => t === 'EXPORT_UNDER_LUT' || t === 'SEZ_UNDER_LUT';

/** ISO 3166-1 two-letter codes; India is left out of the countries an export goes to. */
const CODES =
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(' ');

let names: Intl.DisplayNames | null = null;
/** A country's English name from its code ("AE" → "United Arab Emirates"), else the code. */
export function countryName(code: string | null | undefined): string {
  if (!code) return '';
  try {
    names ??= new Intl.DisplayNames(['en'], { type: 'region' });
    return names.of(code) ?? code;
  } catch {
    return code;
  }
}

/** The countries an export may go to, by name. */
export const COUNTRY_OPTIONS = (() => {
  const list = CODES.map((code) => ({ code, name: countryName(code) }));
  return list.sort((a, b) => a.name.localeCompare(b.name));
})();

/** A customer's country as typed ("United Arab Emirates", "UAE", "ae") as a code, when it reads as one. */
export function countryCodeFor(text: string | null | undefined): string {
  const t = text?.trim() ?? '';
  if (!t) return '';
  const upper = t.toUpperCase();
  if (upper.length === 2 && CODES.includes(upper)) return upper;
  return COUNTRY_OPTIONS.find((c) => c.name.toLowerCase() === t.toLowerCase())?.code ?? '';
}
