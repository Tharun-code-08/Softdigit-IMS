import { gstStateCodeFromTaxId, type GstSupplyType } from './gst-supply-type';

/**
 * The GST state codes (the first two digits of a GSTIN, and the place of supply), mirrored from the API's
 * common/utils/gst-states.ts and place-of-supply.ts.
 */
export type GstState = { code: string; name: string; abbr: string; legacy?: boolean };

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

/** The states a place of supply can be (the legacy codes are only read from old GSTINs). */
export const PLACE_OF_SUPPLY_STATES = GST_STATES.filter((s) => !s.legacy);

const byCode = new Map(GST_STATES.map((s) => [s.code, s]));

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

/** The GST state code for a code, abbreviation, name or common other spelling; null when it is not a state. */
export function gstStateCode(text: string | null | undefined): string | null {
  const value = normalise(text ?? '');
  if (!value) return null;
  if (/^\d{1,2}$/.test(value)) {
    const code = value.padStart(2, '0');
    return byCode.has(code) ? code : null;
  }
  return byText.get(value) ?? null;
}

/** "Karnataka (29)"; the bare code when it is not a GST state; null when there is none. */
export function formatPlaceOfSupply(code: string | null | undefined): string | null {
  if (!code) return null;
  // Exports (slice 9.3) are supplied outside India.
  if (code === '96') return 'Other countries (96)';
  const state = byCode.get(code);
  return state ? `${state.name} (${code})` : code;
}

function gstinState(taxId: string | null | undefined): string | null {
  const code = gstStateCodeFromTaxId(taxId);
  return code && byCode.has(code) ? code : null;
}

/** A customer's or supplier's GST state: its GSTIN's, else the state in its address. */
export function partyGstStateCode(party: { taxId?: string | null; state?: string | null } | null | undefined): string | null {
  return gstinState(party?.taxId) ?? gstStateCode(party?.state);
}

type ShopLike = { taxId?: string | null; gstRegistration?: { stateCode: string } | null } | null | undefined;

/** A shop's GST state: its GSTIN's, else its GST registration's. */
export function shopGstStateCode(shop: ShopLike): string | null {
  return gstinState(shop?.taxId) ?? shop?.gstRegistration?.stateCode ?? null;
}

/** Where a sale is supplied: the customer's GSTIN state, else the state in their address, else the shop's own. */
export function defaultPlaceOfSupply(customer: { taxId?: string | null; state?: string | null } | null | undefined, shop: ShopLike): string | null {
  return partyGstStateCode(customer) ?? shopGstStateCode(shop);
}

/** In-state (CGST + SGST) or out-of-state (IGST): the shop's state against the place of supply; either unknown is in-state. */
export function supplyTypeForPlace(shop: ShopLike, placeOfSupply: string | null | undefined): GstSupplyType {
  const shopState = shopGstStateCode(shop);
  if (!shopState || !placeOfSupply) return 'INTRA_STATE';
  return shopState === placeOfSupply ? 'INTRA_STATE' : 'INTER_STATE';
}
