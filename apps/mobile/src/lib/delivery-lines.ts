import type { FieldErrors } from '@/lib/errors';
import { documentStatus } from '@/lib/kit/document-status';
import { serialProblem } from '@/lib/serials';

/** What to deliver from a confirmed order: what is left on each line, or less, and never more. Pure rules, tested in delivery-lines.test.ts. */
export type OrderLineLeft = {
  id: string;
  label: string;
  ordered: number;
  shipped: number;
  /** Serial-numbered, with serial numbers switched on. */
  serialised?: boolean;
};

/** Why nothing more can be delivered on an order, or null while something can. */
export function deliveryIsOver({ soNumber, status, items }: { soNumber: string; status: string; items: readonly { quantity: number; shippedQty?: number }[] }): string | null {
  if (status !== 'CONFIRMED') return `${soNumber} is ${documentStatus('sales-order', status).label.toLowerCase()} by now. Only a confirmed order is delivered.`;
  return items.some(({ quantity, shippedQty = 0 }) => leftToShip({ ordered: quantity, shipped: shippedQty }) > 0) ? null : `Everything on ${soNumber} has been delivered.`;
}

/** Only what somebody has typed, by the id of the line: what is left stands in the form without them. */
export type DeliveryForm = { typed: Record<string, string>; serials: Record<string, string[]> };
export const emptyDelivery = (): DeliveryForm => ({ typed: {}, serials: {} });
export const isEmptyDelivery = ({ typed, serials }: DeliveryForm): boolean => Object.keys(typed).length === 0 && Object.values(serials).every((named) => named.length === 0);

export type DeliveryItem = { salesOrderItemId: string; quantity: number; serialNumbers?: string[] };
export type DeliveryBody = { salesOrderId: string; items: DeliveryItem[] };
/** As an older version of the app kept it until its end was known: with the form beside it. */
export type KeptDelivery = DeliveryBody & { shown?: DeliveryForm };
export const keptDeliveryForm = ({ shown }: KeptDelivery): Partial<DeliveryForm> => shown ?? {};
/** What goes to the server of it: exactly as it was, or the same key would stand for something else. */
export const deliveryRequest = ({ salesOrderId, items }: KeptDelivery): DeliveryBody => ({ salesOrderId, items });

/** As many decimals as the server keeps. */
const KEPT = 10_000;
export const leftToShip = ({ ordered, shipped }: Pick<OrderLineLeft, 'ordered' | 'shipped'>): number => Math.max(0, Math.round((ordered - shipped) * KEPT) / KEPT);

export const quantityOf = (line: OrderLineLeft, { typed }: Pick<DeliveryForm, 'typed'>): string => typed[line.id] ?? String(leftToShip(line));

/** An empty field means that nothing of the line goes. */
const goes = (line: OrderLineLeft, form: DeliveryForm): boolean => leftToShip(line) > 0 && Number(quantityOf(line, form).trim() || 0) !== 0;

function quantityProblem(line: OrderLineLeft, form: DeliveryForm): string | null {
  const text = quantityOf(line, form).trim();
  const left = leftToShip(line);
  if (!/^\d*(\.\d+)?$/.test(text)) return 'Enter the quantity as a number';
  if (Number(text || 0) > left) return `Only ${left} left to deliver`;
  // What is left of it can have more.
  return /\.\d{4}/.test(text) && Number(text) !== left ? 'Use at most 3 decimals' : null;
}

/** What is wrong, by the fields of the form: `typed.<line>` and `serials.<line>`. */
export function deliveryProblems(lines: readonly OrderLineLeft[], form: DeliveryForm): FieldErrors {
  const open = lines.filter((line) => leftToShip(line) > 0);
  const wrong = Object.fromEntries(open.flatMap((line) => {
    const quantity = quantityProblem(line, form);
    if (quantity) return [[`typed.${line.id}`, quantity]];
    const serials = line.serialised && goes(line, form) ? serialProblem(line.label, quantityOf(line, form), form.serials[line.id] ?? []) : null;
    return serials ? [[`serials.${line.id}`, serials]] : [];
  }));
  const isNothing = Object.keys(wrong).length === 0 && !open.some((line) => goes(line, form));
  return isNothing && open[0] ? { [`typed.${open[0].id}`]: 'Enter a quantity for at least one item' } : wrong;
}

/** What is sent, once nothing is wrong. */
export const deliveryItems = (lines: readonly OrderLineLeft[], form: DeliveryForm): DeliveryItem[] =>
  lines.filter((line) => goes(line, form)).map((line) => ({
    salesOrderItemId: line.id, quantity: Number(quantityOf(line, form)), ...(line.serialised ? { serialNumbers: form.serials[line.id] ?? [] } : {}),
  }));
