/**
 * E-way bill forms on the phone (mobile 3.4, V4): what is typed, checked in plain words, and the request the server
 * takes. The server fills the goods, values and addresses from the invoice or delivery note.
 */
export type TransportForm = { vehicleNumber: string; distanceKm: string; transporterName: string; transporterGstin: string };
export type TransportBody = { transportMode: 'ROAD'; vehicleNumber?: string; distanceKm?: number; transporterName?: string; transporterGstin?: string };

export const emptyTransport: TransportForm = { vehicleNumber: '', distanceKm: '', transporterName: '', transporterGstin: '' };

/** A vehicle number as the portal takes it: capitals and digits, no spaces or dashes (KA01AB1234). */
export const cleanVehicle = (value: string) => value.toUpperCase().replace(/[\s-]/g, '');

/** As the server checks it (gsp/eway-bill-payload VEHICLE_NUMBER): a regular plate, or a temporary TR number. */
const VEHICLE = /^([A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}|TR[A-Z0-9]{6,13})$/;
const GSTIN = /^\d{2}[A-Z0-9]{13}$/;

export function vehicleProblem(value: string): string | null {
  const vehicle = cleanVehicle(value);
  if (!vehicle) return null;
  return VEHICLE.test(vehicle) ? null : `The vehicle number ${vehicle} doesn’t look right (like KA01AB1234).`;
}

/** `saved` is the number the bill already holds: a draft takes plates the check here does not know (BH series), so it is not checked again. */
export function transportBody(form: TransportForm, saved?: string | null): { body: TransportBody; problem: null } | { body: null; problem: string } {
  const body: TransportBody = { transportMode: 'ROAD' };
  const vehicle = cleanVehicle(form.vehicleNumber);
  const badVehicle = vehicle === cleanVehicle(saved ?? '') ? null : vehicleProblem(vehicle);
  if (badVehicle) return { body: null, problem: badVehicle };
  if (vehicle) body.vehicleNumber = vehicle;
  const distance = form.distanceKm.trim();
  if (distance) {
    if (!/^\d+$/.test(distance) || Number(distance) < 1 || Number(distance) > 4000) return { body: null, problem: 'Enter the distance in whole kilometres, 1 to 4000.' };
    body.distanceKm = Number(distance);
  }
  const name = form.transporterName.trim();
  if (name) body.transporterName = name;
  const gstin = form.transporterGstin.trim().toUpperCase();
  if (gstin) {
    if (!GSTIN.test(gstin)) return { body: null, problem: 'The transporter’s GSTIN is 15 characters, starting with 2 digits.' };
    body.transporterGstin = gstin;
  }
  return { body, problem: null };
}

/** The 12-digit number the e-way bill portal issued, typed by hand. */
export function portalNumberProblem(value: string): string | null {
  return /^\d{12}$/.test(value.replace(/\s/g, '')) ? null : 'The e-way bill number is the 12 digits the portal gave.';
}

export const CANCEL_REASONS = [
  { value: 'DUPLICATE', label: 'Duplicate' },
  { value: 'ORDER_CANCELLED', label: 'Order cancelled' },
  { value: 'DATA_ENTRY_MISTAKE', label: 'Wrong details' },
  { value: 'OTHERS', label: 'Other' },
] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number]['value'];

export const VEHICLE_REASONS = [
  { value: 'BREAKDOWN', label: 'Breakdown' },
  { value: 'TRANSHIPMENT', label: 'Transhipment' },
  { value: 'FIRST_TIME', label: 'First vehicle' },
  { value: 'OTHERS', label: 'Other' },
] as const;
export type VehicleReason = (typeof VEHICLE_REASONS)[number]['value'];

export type VehicleForm = { vehicleNumber: string; fromPlace: string; fromStateCode: string; reason: VehicleReason; remark: string };

/** A change of vehicle on a bill generated through the GST portal: where the goods are now, and why. */
export function vehicleChangeBody(form: VehicleForm) {
  const vehicleNumber = cleanVehicle(form.vehicleNumber);
  if (!vehicleNumber) return { body: null, problem: 'Enter the new vehicle number.' } as const;
  const bad = vehicleProblem(vehicleNumber);
  if (bad) return { body: null, problem: bad } as const;
  const fromPlace = form.fromPlace.trim();
  if (!fromPlace) return { body: null, problem: 'Say where the goods are now (a town or city).' } as const;
  if (!/^\d{2}$/.test(form.fromStateCode.trim())) return { body: null, problem: 'Enter the state as its 2-digit GST code (e.g. 33 for Tamil Nadu).' } as const;
  const remark = form.remark.trim();
  if (!remark) return { body: null, problem: 'Say why the vehicle changed.' } as const;
  return { body: { vehicleNumber, fromPlace: fromPlace.slice(0, 50), fromStateCode: form.fromStateCode.trim(), reason: form.reason, remark: remark.slice(0, 50), transportMode: 'ROAD' as const }, problem: null } as const;
}

/** Whether a portal-generated bill can still be cancelled there (within 24 hours of generating it). */
export function canCancelOnPortal(generatedAt: string | null | undefined, now = Date.now()): boolean {
  if (!generatedAt) return false;
  return now - new Date(generatedAt).getTime() < 24 * 60 * 60 * 1000;
}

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

export const MISSING_WORDS: Record<MissingField, string> = {
  vehicleNumber: 'The vehicle number',
  distanceKm: 'The distance in kilometres',
  fromGstin: 'The sender’s GSTIN',
  fromPincode: 'The sender’s PIN code',
  fromStateCode: 'The sender’s state',
  toPincode: 'The receiver’s PIN code',
  toStateCode: 'The receiver’s state',
  hsn: 'The HSN code of some goods',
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

/** What was typed to fill the gaps; `hsn` is by the line's position. */
export type FixForm = Partial<Record<Exclude<MissingField, 'hsn'>, string>> & { hsn?: Record<number, string> };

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
export function patchLines(items: readonly EwayLine[], hsn: Record<number, string>) {
  return items.map((item, index) => ({
    ...(item.productId ? { productId: item.productId } : {}),
    productName: item.productName,
    ...(item.description ? { description: item.description } : {}),
    hsnCode: (hsn[index] ?? item.hsnCode ?? '').trim(),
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

/** The change that fills the gaps, or the first thing to put right. Every missing field must be given. */
export function fixBody(
  bill: ReadinessBill,
  missing: readonly MissingField[],
  form: FixForm,
): { body: FixBody; problem: null } | { body: null; problem: string } {
  const body: FixBody = {};
  const wrong = (problem: string) => ({ body: null, problem });
  for (const field of missing) {
    if (field === 'hsn') {
      const items = bill.items ?? [];
      const typed = form.hsn ?? {};
      for (const [index, item] of items.entries()) {
        if (!blank(item.hsnCode)) continue;
        if (!/^\d{4,8}$/.test((typed[index] ?? '').trim())) return wrong(`Enter the HSN code of ${item.productName} (4 to 8 digits).`);
      }
      body.items = patchLines(items, typed);
      continue;
    }
    const value = (form[field] ?? '').trim();
    if (!value) return wrong(`${MISSING_WORDS[field]} is still needed.`);
    if (field === 'vehicleNumber') {
      // The portal has already taken this number, so its shape is not checked again: BH-series plates are shaped differently.
      const vehicle = cleanVehicle(value);
      if (!/^[A-Z0-9]{1,20}$/.test(vehicle)) return wrong('Enter the vehicle number in letters and digits, up to 20.');
      body.vehicleNumber = vehicle;
    } else if (field === 'distanceKm') {
      if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 4000) return wrong('Enter the distance in whole kilometres, 1 to 4000.');
      body.distanceKm = Number(value);
    } else if (field === 'fromGstin') {
      const gstin = value.toUpperCase();
      if (!GSTIN.test(gstin)) return wrong('A GSTIN is 15 characters, starting with 2 digits.');
      body.fromGstin = gstin;
    } else if (field === 'fromPincode' || field === 'toPincode') {
      if (!/^[1-9]\d{5}$/.test(value)) return wrong('A PIN code is 6 digits.');
      body[field] = value;
    } else {
      if (!/^\d{2}$/.test(value)) return wrong('Enter the state as its 2-digit GST code (e.g. 33 for Tamil Nadu).');
      body[field] = value;
    }
  }
  return { body, problem: null };
}

/**
 * "Valid until" as the portal shows it, India time. A date alone means the end of that day, as a bare date would be
 * read as that morning. Empty: the server works it out from the distance.
 */
export function validUptoValue(date: string, time: string): { value: string | undefined; problem: null } | { value: undefined; problem: string } {
  const day = date.trim();
  const clock = time.trim();
  if (!day) return clock ? { value: undefined, problem: 'Choose the date it is valid until.' } : { value: undefined, problem: null };
  const match = /^(\d{1,2}):(\d{2})$/.exec(clock || '23:59');
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return { value: undefined, problem: 'Enter the time like 18:30.' };
  return { value: `${day}T${match[1].padStart(2, '0')}:${match[2]}:00+05:30`, problem: null };
}

/** The reasons in a refusal to record the number or to make the bill ready, as the server lists them. */
export function refusalReasons(error: unknown): string[] {
  const data = (error as { response?: { data?: unknown } } | null | undefined)?.response?.data;
  const outer = data as { error?: unknown; details?: unknown } | null | undefined;
  const body = (outer?.error && typeof outer.error === 'object' ? outer.error : outer) as { details?: unknown } | null | undefined;
  return Array.isArray(body?.details) ? body.details.filter((d): d is string => typeof d === 'string' && d.length > 0) : [];
}
