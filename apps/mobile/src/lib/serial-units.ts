/** One unit of a product by its serial number: where it is, who bought it, and what happened to it. Pure rules, tested in serial-units.test.ts. */
import { humanizeCode } from '@/lib/format';
import type { Status } from '@/lib/kit/status';

/** In the words of the website. */
const STATUSES = {
  IN_STOCK: { label: 'In stock', tone: 'success' },
  SOLD: { label: 'Sold', tone: 'info' },
  RETURNED: { label: 'Returned to supplier', tone: 'warning' },
  SCRAPPED: { label: 'Scrapped', tone: 'danger' },
  ISSUED: { label: 'Issued for use', tone: 'default' },
} as const satisfies Record<string, Status>;
export type SerialStatus = keyof typeof STATUSES;
export const SERIAL_STATUSES = Object.keys(STATUSES) as SerialStatus[];

const ofCode = <T>(known: Readonly<Record<string, T>>, code: string): T | undefined => (Object.prototype.hasOwnProperty.call(known, code) ? known[code] : undefined);
/** One of a newer server is said in plain words. */
export const serialStatus = (code: string): Status => ofCode<Status>(STATUSES, code) ?? { label: humanizeCode(code) || 'Unknown', tone: 'default' };
export const SERIAL_CHIPS = [{ value: '', label: 'All' }, ...SERIAL_STATUSES.map((code) => ({ value: code, label: STATUSES[code].label }))];

const EVENTS: Readonly<Record<string, string>> = {
  RECEIVED: 'Received',
  WARRANTY_SET: 'Warranty changed',
  SOLD: 'Sold',
  RETURNED_BY_CUSTOMER: 'Returned by the customer',
  RETURNED_TO_SUPPLIER: 'Returned to the supplier',
  SCRAPPED: 'Scrapped',
  ISSUED: 'Issued for use',
  TRANSFERRED: 'Moved to another shop',
  LOST_IN_COUNT: 'Missing in a stock count',
  FOUND_IN_COUNT: 'Found in a stock count',
};
export const serialEvent = (code: string): string => ofCode(EVENTS, code) ?? humanizeCode(code);

export type SerialUnit = {
  id: string;
  serial: string;
  status: string;
  product: { id: string; productCode: string; description: string };
  shop: { id: string; shopName: string };
  storageLocation: { code: string; name: string } | null;
  receipt: { id: string; grNumber: string; grDate: string; supplierName: string } | null;
  /** The last day of it. */
  warrantyEnd: string | null;
  customer: { id: string; customerName: string } | null;
  soldOn: string | null;
  notes: string | null;
};
export type SerialEvent = { id: string; event: string; documentNumber: string | null; notes: string | null; createdAt: string };
export type SerialHistory = SerialUnit & { events: SerialEvent[] };

/** So many the server sends at once, those that changed last. */
export const MOST_SERIALS = 200;
/** And never more than this, for finding one by its whole number among those that only contain it. */
export const MOST_ASKED = 500;
/** The server takes no longer one. */
export const LONGEST_SERIAL = 100;

/** The units that have this very number. The server also finds it as a part of another one, in the code of a product and in the name of a customer. Two products can have the same one. */
export const withSerial = <T extends Pick<SerialUnit, 'serial'>>(units: readonly T[], code: string): T[] => units.filter(({ serial }) => serial.toUpperCase() === code.trim().toUpperCase());

/** "Sold to Anand Stores", or the shop where it is. */
export const whereIs = ({ status, customer, shop }: Pick<SerialUnit, 'status' | 'customer' | 'shop'>): string => (status === 'SOLD' && customer ? `Sold to ${customer.customerName}` : shop.shopName);
/** Days are compared as they are written. The last day still counts. */
export const isWarrantyOver = ({ warrantyEnd }: Pick<SerialUnit, 'warrantyEnd'>, today: string): boolean => warrantyEnd !== null && warrantyEnd.slice(0, 10) < today;
