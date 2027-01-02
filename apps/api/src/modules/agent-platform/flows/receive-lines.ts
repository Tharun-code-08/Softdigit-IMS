import { amount } from './add-product-answer';

/** A line of a purchase order that still has something to receive, as the form shows it and the session remembers it. */
export type ReceivableLine = {
  /** The number shown in the form ("1)"): the line's place in what is left to receive. The form is matched by this, never by name. */
  n: number;
  productId: string;
  name: string;
  remaining: number;
  rate: number;
  uom: string;
  serialised: boolean;
  expiry: 'NONE' | 'OPTIONAL' | 'MANDATORY';
};

/** What a receive form's session remembers: the order, the shop, what was offered and what was shown. */
export type ReceiveContext = { poId: string; poNumber: string; shopId: string; locations: string[]; lines: ReceivableLine[]; shown: number };

/** The box holds 600 characters; the prefill leaves room for the batch and expiry a person adds. */
export const RECEIVE_TEXT_BUDGET = 400;
const NAME_SHOWN = 30;

const clean = (s: string) => s.replace(/[\r\n,]+/g, ' ').replace(/\s+/g, ' ').trim();
const plain = (n: number) => String(Math.round(n * 10_000) / 10_000);

/**
 * The text the form opens with: one line per order line still to receive, "1) Basmati rice 5kg, 10", with the quantity left as the
 * quantity to receive. The person changes the quantity (0 or deleting the line receives none) and may add ", batch, expiry". As many
 * lines as fit the box are shown; the rest stay on the order for the next receipt.
 */
export function formatReceiveText(lines: ReceivableLine[]): { text: string; shown: number } {
  const out: string[] = [];
  let used = 0;
  for (const l of lines) {
    const line = `${l.n}) ${clean(l.name).slice(0, NAME_SHOWN)}, ${plain(l.remaining)}`;
    if (out.length > 0 && used + line.length + 1 > RECEIVE_TEXT_BUDGET) break;
    out.push(line);
    used += line.length + 1;
  }
  return { text: out.join('\n'), shown: out.length };
}

/** A calendar date from "2027-03-31", "31/03/2027", "31-03-27" or "31.3.2027": null when it is not a real date. */
export function parseReceiptDate(raw: string): string | null {
  const t = raw.trim();
  let y: number, m: number, d: number;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(t);
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (dmy) [d, m, y] = [Number(dmy[1]), Number(dmy[2]), dmy[3]!.length === 2 ? 2000 + Number(dmy[3]) : Number(dmy[3])];
  else return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** One line of what was typed. A `quantity` of null or 0 means none of this line is received. */
export type ReceiveRow = { n: number; quantity: number | null; batch: string | null; expiry: string | null };

/**
 * Reads the receive text. Each line starts with its number ("1)", "2.", "3:"), then the name (ignored: the number says which line),
 * the quantity, and optionally a batch and an expiry date. Anything that does not fit is a problem, said with the line it is on.
 */
export function parseReceiveText(text: unknown): { rows: ReceiveRow[]; problems: string[] } {
  const rows: ReceiveRow[] = [];
  const problems: string[] = [];
  if (typeof text !== 'string') return { rows, problems };
  const seen = new Set<number>();
  for (const raw of text.split(/[\r\n]+/)) {
    const line = raw.trim();
    if (!line) continue;
    const head = /^(\d{1,3})\s*[).:]\s*(.*)$/.exec(line);
    if (!head) {
      problems.push(`“${line.slice(0, 40)}”: start each line with its number, like 1) or 2)`);
      continue;
    }
    const n = Number(head[1]);
    if (seen.has(n)) {
      problems.push(`Line ${n} is there twice`);
      continue;
    }
    seen.add(n);
    const parts = head[2]!.split(',').map((p) => p.trim());
    if (parts.length > 4) {
      problems.push(`Line ${n}: too many commas. Write: ${n}) name, quantity, batch, expiry date`);
      continue;
    }
    const qtyText = parts[1] ?? '';
    const quantity = qtyText === '' ? 0 : amount(qtyText);
    if (quantity === null) {
      problems.push(`Line ${n}: the quantity “${qtyText.slice(0, 20)}” is not a number`);
      continue;
    }
    const batch = parts[2] ? parts[2].slice(0, 40) : null;
    let expiry: string | null = null;
    if (parts[3]) {
      expiry = parseReceiptDate(parts[3]);
      if (!expiry) {
        problems.push(`Line ${n}: the expiry date “${parts[3].slice(0, 20)}” is not a date: write it like 31/03/2027`);
        continue;
      }
    }
    rows.push({ n, quantity, batch, expiry });
  }
  return { rows, problems };
}

/** A line to receive: which product, at the price of its line, how much, and the batch and expiry the person gave (if any). */
export type ReceiveItem = { n: number; productId: string; rate: number; quantity: number; batchNumber?: string; expiryDate?: string };

export type ReceiveAnswer = {
  items: ReceiveItem[];
  /** The location the person chose (a warehouse with one location, or none, is the handler's to resolve). */
  storageLocationId?: string;
  supplierRef?: string;
  remarks?: string;
  /** Every line of the order was received in full: a full receipt, otherwise a partial one. */
  full: boolean;
};

export type ReceivePrefill = Partial<{ items: string; storageLocationId: string; supplierRef: string; remarks: string }>;

export type ReceiveCheck = { ok: true; value: ReceiveAnswer } | { ok: false; problems: string[]; prefill: ReceivePrefill };

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/**
 * Checks what the receive form sent against what the order still had to receive when the form opened: only lines of this order,
 * no more than is left on a line, at least one line with something received, and a real expiry date where the product needs one.
 * A product with serial numbers is refused (it cannot be received from a text line). The handler checks the same figures again
 * against the order as it is now.
 */
export function checkReceiveAnswer(raw: Record<string, unknown>, context: ReceiveContext): ReceiveCheck {
  const parsed = parseReceiveText(raw.items);
  const problems = [...parsed.problems];
  const prefill: ReceivePrefill = {};
  const itemsText = typeof raw.items === 'string' ? raw.items.trim() : '';
  if (itemsText) prefill.items = itemsText.slice(0, 2_000);

  const items: ReceiveItem[] = [];
  for (const row of parsed.rows) {
    const line = context.lines.find((l) => l.n === row.n);
    if (!line) {
      problems.push(`Line ${row.n} is not on this order`);
      continue;
    }
    if (!row.quantity) continue;
    if (row.quantity > line.remaining + 0.00005) {
      problems.push(`Line ${row.n} (${clean(line.name).slice(0, NAME_SHOWN)}): only ${plain(line.remaining)} left on the order`);
      continue;
    }
    if (line.serialised) {
      problems.push(`Line ${row.n} (${clean(line.name).slice(0, NAME_SHOWN)}) needs serial numbers: receive it on the Goods receipts page`);
      continue;
    }
    if (line.expiry === 'MANDATORY' && !row.expiry) {
      problems.push(`Line ${row.n} (${clean(line.name).slice(0, NAME_SHOWN)}) needs an expiry date: add it after the quantity, like ${row.n}) name, ${plain(row.quantity)}, batch, 31/03/2027`);
      continue;
    }
    items.push({ n: row.n, productId: line.productId, rate: line.rate, quantity: row.quantity, ...(row.batch ? { batchNumber: row.batch } : {}), ...(row.expiry ? { expiryDate: row.expiry } : {}) });
  }
  if (parsed.rows.length > 0 && items.length === 0 && problems.length === 0) problems.push('Nothing to receive: give a quantity for at least one line');
  if (parsed.rows.length === 0 && problems.length === 0) problems.push('Nothing to receive: keep at least one line, like 1) name, 10');

  const location = text(raw.storage_location);
  const storageLocationId = location && location !== 'none' ? location : undefined;
  if (storageLocationId) {
    if (!context.locations.includes(storageLocationId)) problems.push('Choose a storage location from the list.');
    else prefill.storageLocationId = storageLocationId;
  }
  const supplierRef = text(raw.supplier_ref);
  if (supplierRef.length > 60) problems.push('The supplier’s bill or challan number is too long (60 characters at most).');
  else if (supplierRef) prefill.supplierRef = supplierRef;
  const remarks = text(raw.remarks);
  if (remarks.length > 200) problems.push('Remarks are too long (200 letters at most).');
  else if (remarks) prefill.remarks = remarks;

  if (problems.length > 0) return { ok: false, problems, prefill };
  const receivedAll = context.lines.every((l) => {
    const got = items.find((i) => i.n === l.n);
    return Boolean(got) && Math.abs(got!.quantity - l.remaining) < 0.00005;
  });
  return { ok: true, value: { items, ...(storageLocationId ? { storageLocationId } : {}), ...(supplierRef ? { supplierRef } : {}), ...(remarks ? { remarks } : {}), full: receivedAll } };
}
