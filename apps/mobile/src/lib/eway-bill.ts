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

export function transportBody(form: TransportForm): { body: TransportBody; problem: null } | { body: null; problem: string } {
  const body: TransportBody = { transportMode: 'ROAD' };
  const vehicle = cleanVehicle(form.vehicleNumber);
  const badVehicle = vehicleProblem(vehicle);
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
