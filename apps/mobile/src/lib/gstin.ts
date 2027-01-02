/** The GST number of a customer or a supplier: what is wrong with it, and what the GST portal says of it. Pure, tested in gstin.test.ts. */
import { gstStateName } from '@/lib/gst-states';
import { fieldsOf, words } from '@/lib/report-page';
import type { Status } from '@/lib/kit/status';

export const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const SIGNS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export const cleanGstin = (typed: string): string => typed.trim().toUpperCase();

/** The last of its 15 characters, which follows from the others. As in the server's common/utils/gstin. */
export function lastSign(gstin: string): string {
  const sum = [...gstin.slice(0, 14)].reduce((so, sign, index) => {
    const product = SIGNS.indexOf(sign) * (index % 2 === 0 ? 1 : 2);
    return so + Math.floor(product / 36) + (product % 36);
  }, 0);
  return SIGNS[(36 - (sum % 36)) % 36];
}

/**
 * What is wrong with a typed one. `saved`: that of the record, which is not looked at again. The server takes any text there, such as the tax number of another country, and
 * nobody could change the phone number of such a customer any more.
 */
export function gstinProblem(typed: string, saved = ''): string | undefined {
  const gstin = cleanGstin(typed);
  if (!gstin || gstin === cleanGstin(saved)) return undefined;
  if (!GSTIN.test(gstin)) return 'A GSTIN has 15 characters, like 29ABCDE1234F1ZW';
  return lastSign(gstin) === gstin[14] ? undefined : 'Check this GSTIN. Its last character does not fit the others, so one of them is wrong';
}

/** What the portal says. */
export type GstinDetails = {
  gstin: string;
  legalName: string;
  tradeName: string;
  status: string;
  /** "Proprietorship · Regular" */
  kind: string;
  street: string;
  city: string;
  /** Its name, or '' where the phone does not know the code. */
  state: string;
  postalCode: string;
  cancelledOn: string | null;
};

export function toGstinDetails(raw: unknown): GstinDetails {
  const { gstin, legalName, tradeName, status, constitution, registrationType, address, city, stateCode, pincode, cancelledOn } = fieldsOf(raw);
  return {
    gstin: words(gstin),
    legalName: words(legalName),
    tradeName: words(tradeName),
    status: words(status),
    kind: [constitution, registrationType].map(words).filter(Boolean).join(' · '),
    street: words(address),
    city: words(city),
    state: gstStateName(words(stateCode)) ?? '',
    postalCode: words(pincode),
    cancelledOn: words(cancelledOn) || null,
  };
}

const STATUSES: Record<string, Status> = {
  ACTIVE: { label: 'Active', tone: 'success' }, CANCELLED: { label: 'Cancelled', tone: 'danger' }, SUSPENDED: { label: 'Suspended', tone: 'warning' }, INACTIVE: { label: 'Inactive', tone: 'default' },
};
export const gstinStatus = ({ status }: Pick<GstinDetails, 'status'>): Status => STATUSES[status] ?? STATUSES.INACTIVE;
export const isActiveGstin = ({ status }: Pick<GstinDetails, 'status'>): boolean => status === 'ACTIVE';

type Address = { street: string; city: string; state: string; postalCode: string };
/** "Use these details", as on the website: the address of the portal, where it has one, and a name only where none is typed. */
export function addressFrom({ street, city, state, postalCode }: GstinDetails): Partial<Address> {
  return Object.fromEntries(Object.entries({ street, city, state, postalCode }).filter(([, text]) => text !== ''));
}
export const nameFrom = ({ tradeName, legalName }: GstinDetails, typed: string): string => (typed.trim() ? typed : tradeName || legalName);
/** Ten characters of a GSTIN are the PAN. */
export const panFrom = ({ gstin }: GstinDetails, typed: string): string => (typed.trim() ? typed : gstin.slice(2, 12));
