import { parseItemLines, type ItemLine } from './item-lines';
import { OTHER_SUPPLIER } from './purchase-order.flow';

/** What the form offered: ids only. The database is asked again for everything that matters. */
export type PurchaseOrderOffer = { suppliers: string[]; warehouses: string[] };

/** The supplier the person chose: one from the list (found again in the database by id), or a name typed for one that is not in it. */
export type SupplierChoice = { kind: 'listed'; id: string } | { kind: 'typed'; name: string };

export type PurchaseOrderAnswer = {
  supplier: SupplierChoice;
  warehouseId: string;
  lines: ItemLine[];
  /** The items exactly as typed, to open the form again with. */
  itemsText: string;
  /** The list was longer than a draft takes: the rest was not read. */
  truncated: boolean;
  remarks: string;
};

/** Starting values to open the form again with after a problem: what was typed is kept exactly as typed. */
export type PurchaseOrderPrefill = Partial<{ supplierId: string; supplierName: string; warehouseId: string; items: string; remarks: string }>;

export type PurchaseOrderCheck = { ok: true; value: PurchaseOrderAnswer } | { ok: false; problems: string[]; prefill: PurchaseOrderPrefill };

/** More than any form can send (it holds 600 characters): a bigger value is not from the form, and is not read. */
const MAX_ITEMS_CHARS = 5_000;

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/**
 * Checks what the purchase order form sent. The supplier must be one the form offered (or a typed name), the warehouse one it
 * offered, and the items must have at least one line. The items are read by `parseItemLines`; a line whose quantity was not clearly
 * given is not a problem here: the draft says so and the person fixes it in the chat.
 */
export function checkPurchaseOrderAnswer(raw: Record<string, unknown>, offered: PurchaseOrderOffer | null): PurchaseOrderCheck {
  const problems: string[] = [];
  const prefill: PurchaseOrderPrefill = {};

  const supplierId = text(raw.supplier);
  const typedName = text(raw.supplier_name);
  let supplier: SupplierChoice | null = null;
  if (supplierId === OTHER_SUPPLIER.id) {
    if (typedName.length < 2) problems.push('Type the supplier’s name (at least 2 letters), or choose one from the list.');
    else if (typedName.length > 150) problems.push('The supplier’s name is too long (150 letters at most).');
    else {
      supplier = { kind: 'typed', name: typedName };
      prefill.supplierName = typedName;
    }
  } else if (supplierId && (!offered || offered.suppliers.includes(supplierId))) {
    supplier = { kind: 'listed', id: supplierId };
    prefill.supplierId = supplierId;
  } else problems.push('Choose a supplier from the list.');

  const warehouseId = text(raw.warehouse);
  if (!warehouseId || (offered && !offered.warehouses.includes(warehouseId))) problems.push('Choose a warehouse from the list.');
  else prefill.warehouseId = warehouseId;

  const itemsText = typeof raw.items === 'string' ? raw.items : '';
  const parsed = itemsText.length > MAX_ITEMS_CHARS ? { lines: [], truncated: false } : parseItemLines(itemsText);
  if (itemsText.trim()) prefill.items = itemsText.trim().slice(0, MAX_ITEMS_CHARS);
  if (parsed.lines.length === 0) problems.push('List at least one item, one per line, for example: Rice 5kg, 10, 380');

  const remarks = text(raw.remarks);
  if (remarks.length > 200) problems.push('Remarks are too long (200 letters at most).');
  else if (remarks) prefill.remarks = remarks;

  if (problems.length > 0 || !supplier) return { ok: false, problems, prefill };
  return { ok: true, value: { supplier, warehouseId, lines: parsed.lines, itemsText: itemsText.trim().slice(0, MAX_ITEMS_CHARS), truncated: parsed.truncated, remarks } };
}
