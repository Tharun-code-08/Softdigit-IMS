import { serialProblem } from './serials';

/**
 * Quantities to deliver from a confirmed order (mobile 3.2, R3): what is left on each line, as typed, never more.
 */
export type OrderLineLeft = { id: string; label: string; ordered: number; shipped: number; /** Mobile 3.4: serial-numbered (with the serials module on). */ serialised?: boolean };

export function leftToShip(line: OrderLineLeft): number {
  return Math.max(0, Math.round((line.ordered - line.shipped) * 1000) / 1000);
}

export function deliveryItems(
  lines: OrderLineLeft[],
  typed: Record<string, string>,
  serials: Record<string, string[]> = {},
): { items: { salesOrderItemId: string; quantity: number; serialNumbers?: string[] }[]; problem: null } | { items: null; problem: string } {
  const items: { salesOrderItemId: string; quantity: number; serialNumbers?: string[] }[] = [];
  for (const line of lines) {
    const left = leftToShip(line);
    const text = (typed[line.id] ?? String(left)).trim();
    if (!text) continue;
    if (!/^\d+(\.\d{1,3})?$/.test(text)) return { items: null, problem: `${line.label}: enter the quantity as a number.` };
    const quantity = Number(text);
    if (quantity === 0) continue;
    if (quantity > left) return { items: null, problem: `${line.label}: only ${left} left to deliver.` };
    if (line.serialised) {
      const listed = serials[line.id] ?? [];
      const problem = serialProblem(line.label, quantity, listed);
      if (problem) return { items: null, problem };
      items.push({ salesOrderItemId: line.id, quantity, serialNumbers: listed });
      continue;
    }
    items.push({ salesOrderItemId: line.id, quantity });
  }
  if (!items.length) return { items: null, problem: 'Nothing to deliver: enter a quantity on at least one line.' };
  return { items, problem: null };
}
