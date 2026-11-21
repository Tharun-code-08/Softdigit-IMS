/**
 * The GST state codes: the first two digits of a GSTIN, and the place of supply
 * on invoices and returns. Names and abbreviations follow the GST portal (the
 * abbreviations are Zoho's place-of-supply codes too). Mirrored in the web app's
 * lib/gst-states.ts.
 */
export type GstState = {
  code: string;
  name: string;
  abbr: string;
  /** No longer issued: 25 merged into 26 (2020); 28 is Andhra Pradesh before its division. Recognised in old GSTINs, not offered. */
  legacy?: boolean;
};

export const GST_STATES: readonly GstState[] = [
  { code: '01', name: 'Jammu and Kashmir', abbr: 'JK' },
  { code: '02', name: 'Himachal Pradesh', abbr: 'HP' },
  { code: '03', name: 'Punjab', abbr: 'PB' },
  { code: '04', name: 'Chandigarh', abbr: 'CH' },
  { code: '05', name: 'Uttarakhand', abbr: 'UK' },
  { code: '06', name: 'Haryana', abbr: 'HR' },
  { code: '07', name: 'Delhi', abbr: 'DL' },
  { code: '08', name: 'Rajasthan', abbr: 'RJ' },
  { code: '09', name: 'Uttar Pradesh', abbr: 'UP' },
  { code: '10', name: 'Bihar', abbr: 'BR' },
  { code: '11', name: 'Sikkim', abbr: 'SK' },
  { code: '12', name: 'Arunachal Pradesh', abbr: 'AR' },
  { code: '13', name: 'Nagaland', abbr: 'NL' },
  { code: '14', name: 'Manipur', abbr: 'MN' },
  { code: '15', name: 'Mizoram', abbr: 'MZ' },
  { code: '16', name: 'Tripura', abbr: 'TR' },
  { code: '17', name: 'Meghalaya', abbr: 'ML' },
  { code: '18', name: 'Assam', abbr: 'AS' },
  { code: '19', name: 'West Bengal', abbr: 'WB' },
  { code: '20', name: 'Jharkhand', abbr: 'JH' },
  { code: '21', name: 'Odisha', abbr: 'OD' },
  { code: '22', name: 'Chhattisgarh', abbr: 'CG' },
  { code: '23', name: 'Madhya Pradesh', abbr: 'MP' },
  { code: '24', name: 'Gujarat', abbr: 'GJ' },
  { code: '25', name: 'Daman and Diu', abbr: 'DD', legacy: true },
  { code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu', abbr: 'DN' },
  { code: '27', name: 'Maharashtra', abbr: 'MH' },
  { code: '28', name: 'Andhra Pradesh (before division)', abbr: 'AO', legacy: true },
  { code: '29', name: 'Karnataka', abbr: 'KA' },
  { code: '30', name: 'Goa', abbr: 'GA' },
  { code: '31', name: 'Lakshadweep', abbr: 'LD' },
  { code: '32', name: 'Kerala', abbr: 'KL' },
  { code: '33', name: 'Tamil Nadu', abbr: 'TN' },
  { code: '34', name: 'Puducherry', abbr: 'PY' },
  { code: '35', name: 'Andaman and Nicobar Islands', abbr: 'AN' },
  { code: '36', name: 'Telangana', abbr: 'TS' },
  { code: '37', name: 'Andhra Pradesh', abbr: 'AD' },
  { code: '38', name: 'Ladakh', abbr: 'LA' },
  { code: '97', name: 'Other Territory', abbr: 'OT' },
];

const byCode = new Map(GST_STATES.map((s) => [s.code, s]));

/** Other spellings and codes people write for a state, as typed in an address. */
const ALIASES: Record<string, string> = {
  'j and k': '01',
  'jammu kashmir': '01',
  uttaranchal: '05',
  'new delhi': '07',
  'nct of delhi': '07',
  'delhi ncr': '07',
  orissa: '21',
  or: '21',
  chattisgarh: '22',
  chhatisgarh: '22',
  ct: '22',
  'dadra and nagar haveli': '26',
  'daman and diu': '26',
  dnh: '26',
  dh: '26',
  dd: '26',
  pondicherry: '34',
  'andaman and nicobar': '35',
  tg: '36',
  ap: '37',
};

/** Lower case, "&" as "and", punctuation and extra spaces dropped. */
function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const byText = new Map<string, string>();
for (const state of GST_STATES) {
  if (state.legacy) continue;
  byText.set(normalise(state.name), state.code);
  byText.set(state.abbr.toLowerCase(), state.code);
}
for (const [alias, code] of Object.entries(ALIASES)) byText.set(alias, code);

/** A GST state code (01 to 38, or 97), including the legacy 25 and 28 found in old GSTINs. */
export function isGstStateCode(code: string | null | undefined): boolean {
  return Boolean(code && byCode.has(code));
}

export function gstStateName(code: string | null | undefined): string | null {
  return (code && byCode.get(code)?.name) || null;
}

/** "Karnataka (29)"; the bare code when it is not a GST state; null when there is none. */
export function formatPlaceOfSupply(code: string | null | undefined): string | null {
  if (!code) return null;
  // Exports (slice 9.3) are supplied outside India.
  if (code === '96') return 'Other countries (96)';
  const name = gstStateName(code);
  return name ? `${name} (${code})` : code;
}

/**
 * The GST state code for what someone wrote: a code ("29"), an abbreviation ("KA"),
 * the state's name in any case ("karnataka", "Tamil Nadu"), or a common other
 * spelling ("Orissa", "Pondicherry", "J&K"). Null when it is not a state.
 */
export function gstStateCode(text: string | null | undefined): string | null {
  const value = normalise(text ?? '');
  if (!value) return null;
  if (/^\d{1,2}$/.test(value)) {
    const code = value.padStart(2, '0');
    return byCode.has(code) ? code : null;
  }
  return byText.get(value) ?? null;
}
