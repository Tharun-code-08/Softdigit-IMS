/** The states by the codes that a GSTIN begins with and that a bill has for its place of supply, from the website's lib/gst-states. Tested in gst-states.test.ts. */
import { STATES } from '@/lib/kit/state-names';

const SHORT: Record<string, string> = {
  '01': 'JK', '02': 'HP', '03': 'PB', '04': 'CH', '05': 'UK', '06': 'HR', '07': 'DL', '08': 'RJ', '09': 'UP', '10': 'BR', '11': 'SK', '12': 'AR', '13': 'NL', '14': 'MN', '15': 'MZ', '16': 'TR', '17': 'ML', '18': 'AS',
  '19': 'WB', '20': 'JH', '21': 'OD', '22': 'CG', '23': 'MP', '24': 'GJ', '25': 'DD', '26': 'DN', '27': 'MH', '28': 'AO', '29': 'KA', '30': 'GA', '31': 'LD', '32': 'KL', '33': 'TN', '34': 'PY', '35': 'AN', '36': 'TS',
  '37': 'AD', '38': 'LA', '97': 'OT',
};

export const gstStateName = (code: string): string | null => STATES[SHORT[code] ?? ''] ?? null;

/** Goods that leave the country. */
const ABROAD = '96';
/** "Tamil Nadu (33)", as the website writes it. Null: the bill has none. */
export function placeOfSupplyText(code: string | null | undefined): string | null {
  if (!code) return null;
  if (code === ABROAD) return `Other countries (${code})`;
  const name = gstStateName(code);
  return name ? `${name} (${code})` : code;
}
