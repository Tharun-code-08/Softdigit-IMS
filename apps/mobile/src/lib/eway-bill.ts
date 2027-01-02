import type { FieldErrors } from '@/lib/errors';
import { canEmailInvoice } from '@/lib/invoice-chase';
import { documentStatus } from '@/lib/kit/document-status';

/**
 * What is typed for an e-way bill, checked in plain words, and the requests the server takes. It fills in the goods, values and addresses
 * from the invoice or the delivery note. Pure rules, tested in eway-bill.test.ts.
 */
export type TransportForm = { vehicleNumber: string; distanceKm: string; transporterName: string; transporterGstin: string };
export type TransportBody = { transportMode: 'ROAD'; vehicleNumber?: string; distanceKm?: number; transporterName?: string; transporterGstin?: string };

export const emptyTransport: TransportForm = { vehicleNumber: '', distanceKm: '', transporterName: '', transporterGstin: '' };
export const isEmptyTransport = (form: TransportForm): boolean => Object.values(form).every((value) => value.trim() === '');

/** What it is made from, as the server is asked. */
export type EwaySource = { invoiceId: string } | { deliveryNoteId: string };
/** `shopId`: that of the document, as somebody in another shop would not find it there. */
export type NewEwayBill = { from: EwaySource; body: TransportBody; shopId?: string };
/** As an older version of the app kept it until its end was known: with the form beside it. */
export type KeptEwayBill = NewEwayBill & { shown?: TransportForm };
export const keptTransport = ({ shown }: KeptEwayBill): Partial<TransportForm> => shown ?? {};
/** What goes to the server of it: exactly as it was, or the same key would stand for something else. */
export const ewayRequest = ({ from, body }: KeptEwayBill): { path: string; sent: EwaySource & TransportBody } => ({ path: 'invoiceId' in from ? '/eway-bills/from-invoice' : '/eway-bills/from-delivery-note', sent: { ...from, ...body } });

/** A vehicle number as the portal takes it: capitals and digits, no spaces or dashes (KA01AB1234). */
export const cleanVehicle = (value: string) => value.toUpperCase().replace(/[\s-]/g, '');

/** As the server checks it (gsp/eway-bill-payload VEHICLE_NUMBER): a regular plate, or a temporary TR number. */
const VEHICLE = /^([A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}|TR[A-Z0-9]{6,13})$/;
const GSTIN = /^\d{2}[A-Z0-9]{13}$/;
const STATE_CODE = /^\d{2}$/;
const MOST_KM = 4000;

const vehicleProblem = (vehicle: string): string | null => (VEHICLE.test(vehicle) ? null : `The vehicle number ${vehicle} doesn’t look right (like KA01AB1234)`);
const distanceProblem = (value: string): string | null =>
  /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= MOST_KM ? null : `Enter the distance in whole kilometres, 1 to ${MOST_KM}`;

/** The same value, however it was typed: the server keeps a vehicle and a GSTIN in capitals. */
const asKept: Record<keyof TransportForm, (value: string) => string> = {
  vehicleNumber: cleanVehicle, distanceKm: (value) => value.trim(), transporterName: (value) => value.trim(), transporterGstin: (value) => value.trim().toUpperCase(),
};
const isSameIn = (field: keyof TransportForm) => (one: string, other: string): boolean => asKept[field](one) === asKept[field](other);
/** For `stands` of a form that changes a draft (hooks/use-edit-form), and not for its `same`: a space after "Fast" could not be typed then. */
export const sameTransport = {
  vehicleNumber: isSameIn('vehicleNumber'), distanceKm: isSameIn('distanceKm'), transporterName: isSameIn('transporterName'), transporterGstin: isSameIn('transporterGstin'),
};

/** What is wrong, by field. All of it can be left empty. `saved`: the number the draft holds already. It takes plates that the check here does not know (BH series), so that one is not checked again. */
export function transportProblems(form: TransportForm, saved?: string | null): FieldErrors {
  const vehicle = cleanVehicle(form.vehicleNumber);
  const distance = form.distanceKm.trim();
  const gstin = asKept.transporterGstin(form.transporterGstin);
  const wrong: [keyof TransportForm, string | null][] = [
    ['vehicleNumber', vehicle && vehicle !== cleanVehicle(saved ?? '') ? vehicleProblem(vehicle) : null],
    ['distanceKm', distance ? distanceProblem(distance) : null],
    ['transporterGstin', gstin && !GSTIN.test(gstin) ? 'The transporter’s GSTIN is 15 characters, starting with 2 digits' : null],
  ];
  return Object.fromEntries(wrong.filter((entry): entry is [keyof TransportForm, string] => entry[1] !== null));
}

/** For a new draft: only what was typed. */
export function transportBody(form: TransportForm): TransportBody {
  const vehicleNumber = asKept.vehicleNumber(form.vehicleNumber);
  const distance = asKept.distanceKm(form.distanceKm);
  const transporterName = asKept.transporterName(form.transporterName);
  const transporterGstin = asKept.transporterGstin(form.transporterGstin);
  return {
    transportMode: 'ROAD',
    ...(vehicleNumber ? { vehicleNumber } : {}), ...(distance ? { distanceKm: Number(distance) } : {}), ...(transporterName ? { transporterName } : {}), ...(transporterGstin ? { transporterGstin } : {}),
  };
}

export type TransportChange = Omit<TransportBody, 'transportMode'>;
/** For a draft that is changed: only what is another value. What was emptied goes along as empty, as the server leaves alone what is not named. */
export const transportChange = (typed: Partial<TransportForm>): TransportChange =>
  Object.fromEntries((Object.entries(typed) as [keyof TransportForm, string][]).map(([field, value]) => [field, field === 'distanceKm' ? Number(value.trim() || 0) : asKept[field](value)])) as TransportChange;

/** The transport of a draft as the form shows it. */
export const transportOf = ({ vehicleNumber, distanceKm, transporterName, transporterGstin }: { vehicleNumber?: string | null; distanceKm?: number | null; transporterName?: string | null; transporterGstin?: string | null }): TransportForm => ({
  vehicleNumber: vehicleNumber ?? '', distanceKm: distanceKm ? String(distanceKm) : '', transporterName: transporterName ?? '', transporterGstin: transporterGstin ?? '',
});

/** What the phone has no fields for, or null. `invoiceType`: the GST treatment of the invoice. */
function websiteOnly(invoiceType: string | null | undefined): string | null {
  if (invoiceType === 'EXPORT_WITH_TAX' || invoiceType === 'EXPORT_UNDER_LUT') return 'This is an export: its e-way bill goes to the port of export. Make it on the website, where the port is asked for.';
  return invoiceType === 'SEZ_UNDER_LUT' ? 'This is a supply to an SEZ under a letter of undertaking. Make its e-way bill by hand, on the website.' : null;
}

/** Why no e-way bill is made from an invoice here, or null while one can be. */
export const invoiceEwayIsOver = ({ invoiceNumber, status, invoiceType }: { invoiceNumber: string; status: string; invoiceType?: string | null }): string | null =>
  canEmailInvoice(status) ? websiteOnly(invoiceType) : `${invoiceNumber} is ${documentStatus('invoice', status).label.toLowerCase()}, so no e-way bill is made from it.`;

/** The same for a delivery, which has one at a time. */
export function deliveryEwayIsOver({ dnNumber, status, ewayBills = [] }: { dnNumber: string; status: string; ewayBills?: readonly { status: string }[] }): string | null {
  if (status === 'CANCELLED') return `${dnNumber} is cancelled, so no e-way bill is made from it.`;
  return ewayBills.some((bill) => bill.status !== 'CANCELLED') ? `${dnNumber} already has an e-way bill. Open it from the delivery note.` : null;
}

/** Its name: the portal's number once it has one. The one of a draft is only the server's own. */
export const ewayTitle = ({ status, ewayBillNumber }: { status: string; ewayBillNumber: string }): string => (status === 'DRAFT' ? 'Draft e-way bill' : ewayBillNumber);
/** The other side: whom the goods go to, or come from. */
export const ewayParty = ({ supplyType, fromName, toName }: { supplyType?: string | null; fromName: string; toName: string }): string => (supplyType === 'INWARD' ? fromName : toName);
/** The page of an e-way bill. It names the shop, as the server looks for it there. */
export const ewayRoute = ({ id, shopId }: { id: string; shopId?: string | null }): string => `/eway-bills/${id}${shopId ? `?shop=${shopId}` : ''}`;

export const digitsOnly = (value: string) => value.replace(/\s/g, '');
/** The 12-digit number the e-way bill portal issued, typed by hand. */
export function portalNumberProblem(value: string): string | null {
  return /^\d{12}$/.test(digitsOnly(value)) ? null : 'The e-way bill number is the 12 digits the portal gave';
}

export const CANCEL_REASONS = [
  { value: 'DUPLICATE', label: 'Duplicate' },
  { value: 'ORDER_CANCELLED', label: 'Order cancelled' },
  { value: 'DATA_ENTRY_MISTAKE', label: 'Wrong details' },
  { value: 'OTHERS', label: 'Other' },
] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number]['value'];
/** The longest note that the portal takes with it. */
export const CANCEL_NOTE_MOST = 100;

export const VEHICLE_REASONS = [
  { value: 'BREAKDOWN', label: 'Breakdown' },
  { value: 'TRANSHIPMENT', label: 'Transhipment' },
  { value: 'FIRST_TIME', label: 'First vehicle' },
  { value: 'OTHERS', label: 'Other' },
] as const;
export type VehicleReason = (typeof VEHICLE_REASONS)[number]['value'];

export type VehicleForm = { vehicleNumber: string; fromPlace: string; fromStateCode: string; reason: VehicleReason; remark: string };
export type VehicleBody = VehicleForm & { transportMode: 'ROAD' };
/** The longest place and note that the portal takes. */
export const PORTAL_TEXT_MOST = 50;
const NOT_A_STATE = 'Enter the state as its 2-digit GST code (e.g. 33 for Tamil Nadu)';

/** A change of vehicle on a bill generated through the GST portal: where the goods are now, and why. `now`: the vehicle it has. */
export function vehicleChangeProblems(form: VehicleForm, now: string | null): FieldErrors {
  const vehicle = cleanVehicle(form.vehicleNumber);
  const isSame = vehicle !== '' && vehicle === cleanVehicle(now ?? '');
  const number = !vehicle ? 'Enter the new vehicle number' : isSame ? 'This is the vehicle it has already' : vehicleProblem(vehicle);
  return {
    ...(number ? { vehicleNumber: number } : {}),
    ...(form.fromPlace.trim() ? {} : { fromPlace: 'Say where the goods are now (a town or city)' }),
    ...(STATE_CODE.test(form.fromStateCode.trim()) ? {} : { fromStateCode: NOT_A_STATE }),
    ...(form.remark.trim() ? {} : { remark: 'Say why the vehicle changed' }),
  };
}
export const vehicleChangeBody = ({ vehicleNumber, fromPlace, fromStateCode, reason, remark }: VehicleForm): VehicleBody => ({
  vehicleNumber: cleanVehicle(vehicleNumber), fromPlace: fromPlace.trim().slice(0, PORTAL_TEXT_MOST), fromStateCode: fromStateCode.trim(), reason, remark: remark.trim().slice(0, PORTAL_TEXT_MOST), transportMode: 'ROAD',
});

/** Whether a portal-generated bill can still be cancelled there (within 24 hours of generating it). */
export function canCancelOnPortal(generatedAt: string | null | undefined, now = Date.now()): boolean {
  if (!generatedAt) return false;
  return now - new Date(generatedAt).getTime() < 24 * 60 * 60 * 1000;
}
/** Nothing of it can be changed on the portal any more. */
export const isPastValidity = (validUpto: string | null | undefined, now = Date.now()): boolean => Boolean(validUpto) && new Date(String(validUpto)).getTime() < now;

export type EwayAbility = 'generate' | 'cancel' | 'vehicle' | 'extend' | 'transporter';

/** Whether the shop's connection to the GST portal can do this. Without it, no button for it. */
export const portalCan = (portal: { enabled: boolean; abilities?: readonly string[] } | null | undefined, ability: EwayAbility): boolean =>
  portal?.enabled === true && (portal.abilities?.includes(ability) ?? false);

/** The parts of a draft the portal's number cannot be recorded without. */
export type ReadinessBill = {
  fromGstin?: string | null;
  fromPincode?: string | null;
  fromStateCode?: string | null;
  toPincode?: string | null;
  toStateCode?: string | null;
  transportMode?: string | null;
  vehicleNumber?: string | null;
  distanceKm?: number | null;
  items?: readonly EwayLine[];
};

export type EwayLine = {
  productId?: string | null;
  productName: string;
  description?: string | null;
  hsnCode?: string | null;
  quantity: string | number;
  unit: string;
  taxableAmount?: string | number | null;
  gstRate?: string | number | null;
  cgst?: string | number | null;
  sgst?: string | number | null;
  igst?: string | number | null;
  cess?: string | number | null;
  total: string | number;
};

export type MissingField = 'vehicleNumber' | 'distanceKm' | 'fromGstin' | 'fromPincode' | 'fromStateCode' | 'toPincode' | 'toStateCode' | 'hsn';
type OneField = Exclude<MissingField, 'hsn'>;

export const MISSING_WORDS: Record<OneField, string> = {
  vehicleNumber: 'The vehicle number',
  distanceKm: 'The distance in kilometres',
  fromGstin: 'The sender’s GSTIN',
  fromPincode: 'The sender’s PIN code',
  fromStateCode: 'The sender’s state',
  toPincode: 'The receiver’s PIN code',
  toStateCode: 'The receiver’s state',
};

const blank = (value: string | null | undefined) => !value?.trim();

/** What is still missing, vehicle and distance first: the server checks the same and has the last word. */
export function missingForNumber(bill: ReadinessBill): MissingField[] {
  const missing: MissingField[] = [];
  if ((bill.transportMode ?? 'ROAD') === 'ROAD' && blank(bill.vehicleNumber)) missing.push('vehicleNumber');
  if (!bill.distanceKm || bill.distanceKm <= 0) missing.push('distanceKm');
  for (const field of ['fromGstin', 'fromPincode', 'fromStateCode', 'toPincode', 'toStateCode'] as const) {
    if (blank(bill[field])) missing.push(field);
  }
  if (bill.items?.some((item) => blank(item.hsnCode))) missing.push('hsn');
  return missing;
}

/** What was typed to fill the gaps, by the field. The HSN code of a line goes by its place: "hsn-0", without a dot, which would part it into a field and one below it. */
export type FixForm = Record<string, string>;
export const hsnField = (index: number) => `hsn-${index}`;

export type FixBody = {
  vehicleNumber?: string;
  distanceKm?: number;
  fromGstin?: string;
  fromPincode?: string;
  fromStateCode?: string;
  toPincode?: string;
  toStateCode?: string;
  items?: ReturnType<typeof patchLines>;
};

const number = (value: string | number | null | undefined) => Number(value ?? 0) || 0;

/** Every line, as the server takes them back: a change to one replaces them all. Ids are left out. */
export function patchLines(items: readonly EwayLine[], form: FixForm) {
  return items.map((item, index) => ({
    ...(item.productId ? { productId: item.productId } : {}),
    productName: item.productName,
    ...(item.description ? { description: item.description } : {}),
    hsnCode: (form[hsnField(index)] ?? item.hsnCode ?? '').trim(),
    quantity: number(item.quantity),
    unit: item.unit,
    taxableAmount: number(item.taxableAmount),
    gstRate: number(item.gstRate),
    cgst: number(item.cgst),
    sgst: number(item.sgst),
    igst: number(item.igst),
    cess: number(item.cess),
    total: number(item.total),
  }));
}

function fixProblem(field: OneField, value: string): string | null {
  if (!value) return `${MISSING_WORDS[field]} is still needed`;
  switch (field) {
    case 'vehicleNumber':
      // The portal has already taken this number, so its shape is not checked again: BH-series plates are shaped differently.
      return /^[A-Z0-9]{1,20}$/.test(cleanVehicle(value)) ? null : 'Enter the vehicle number in letters and digits, up to 20';
    case 'distanceKm':
      return distanceProblem(value);
    case 'fromGstin':
      return GSTIN.test(value.toUpperCase()) ? null : 'A GSTIN is 15 characters, starting with 2 digits';
    case 'fromPincode':
    case 'toPincode':
      return /^[1-9]\d{5}$/.test(value) ? null : 'A PIN code is 6 digits';
    default:
      return STATE_CODE.test(value) ? null : NOT_A_STATE;
  }
}

const typedIn = (form: FixForm, field: string) => (form[field] ?? '').trim();
/** The lines without an HSN code, by their place. */
const linesWithoutHsn = ({ items = [] }: ReadinessBill): number[] => items.flatMap(({ hsnCode }, index) => (blank(hsnCode) ? [index] : []));

/** What is still wrong with what fills the gaps, by the names of `FixForm`. Every missing field has to be given. */
export function fixProblems(bill: ReadinessBill, missing: readonly MissingField[], form: FixForm): FieldErrors {
  return Object.fromEntries(missing.flatMap((field) => {
    if (field === 'hsn') return linesWithoutHsn(bill).flatMap((index) => (/^\d{4,8}$/.test(typedIn(form, hsnField(index))) ? [] : [[hsnField(index), 'Enter the HSN code (4 to 8 digits)']]));
    const problem = fixProblem(field, typedIn(form, field));
    return problem ? [[field, problem]] : [];
  }));
}

/** The change that fills the gaps, once nothing is wrong, or null when there are none. */
export function fixBody(bill: ReadinessBill, missing: readonly MissingField[], form: FixForm): FixBody | null {
  if (missing.length === 0) return null;
  const valueOf = (field: OneField): string | number => {
    const value = typedIn(form, field);
    if (field === 'distanceKm') return Number(value);
    return field === 'vehicleNumber' ? cleanVehicle(value) : value.toUpperCase();
  };
  return Object.fromEntries(missing.map((field) => (field === 'hsn' ? ['items', patchLines(bill.items ?? [], form)] : [field, valueOf(field)]))) as FixBody;
}

/**
 * "Valid until" as the portal shows it, India time. A date alone means the end of that day, as a bare date would be read as that
 * morning. Without a date the server works it out from the distance.
 */
export const validUptoValue = (date: string, time: string): string | undefined => (date ? `${date}T${time || '23:59'}:00+05:30` : undefined);
