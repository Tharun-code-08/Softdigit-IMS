import { amount } from './add-product-answer';

/** What the person saw when the form opened: the product's values then. Changes are measured from here, never from "now". */
export type EditBefore = {
  name: string;
  category: string;
  brand: string;
  sellingPrice: number;
  purchasePrice: number;
  gstRate: number | null;
  hsnCode: string;
  active: boolean;
};

/** What an edit form's session remembers: which product it is for (never a form field), what was offered, and what was shown. */
export type EditContext = { productId: string; categories: string[]; gst: string[]; before: EditBefore };

/** The checked answer: every value is one the form could have sent. `null` for gst and hsn means "left empty". */
export type EditAnswer = {
  name: string;
  category: string;
  brand: string;
  sellingPrice: number;
  purchasePrice: number;
  gstRate: number | null;
  hsnCode: string | null;
  active: boolean;
};

/** Values worth keeping when the form has to be opened again after a problem. */
export type EditPrefill = Partial<{ name: string; category: string; brand: string; sellingPrice: number; purchasePrice: number; gstRate: number; hsnCode: string; active: boolean }>;

export type EditCheck = { ok: true; value: EditAnswer } | { ok: false; problems: string[]; prefill: EditPrefill };

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');

/** Checks what the edit form sent. Dropdown values must be ones that were offered; the product itself is not in the answer at all. */
export function checkEditProductAnswer(raw: Record<string, unknown>, offered: Pick<EditContext, 'categories' | 'gst'> | null): EditCheck {
  const problems: string[] = [];
  const prefill: EditPrefill = {};

  const name = text(raw.name);
  if (name.length < 2) problems.push('Product name is required (at least 2 letters).');
  else if (name.length > 200) problems.push('Product name is too long (200 letters at most).');
  else prefill.name = name;

  const category = offered ? offered.categories.find((c) => c.toLowerCase() === text(raw.category).toLowerCase()) : text(raw.category) || undefined;
  if (!category) problems.push('Choose a category from the list.');
  else prefill.category = category;

  const brand = text(raw.brand);
  if (brand.length > 120) problems.push('Brand is too long (120 letters at most).');
  else prefill.brand = brand;

  const sellingPrice = amount(raw.selling_price);
  if (sellingPrice === null) problems.push('Selling price must be a number, 0 or more.');
  else prefill.sellingPrice = sellingPrice;

  const purchasePrice = amount(raw.purchase_price);
  if (purchasePrice === null) problems.push('Purchase price must be a number, 0 or more.');
  else prefill.purchasePrice = purchasePrice;

  const gstText = text(raw.gst_rate);
  let gstRate: number | null = null;
  if (gstText !== '') {
    const n = Number(gstText);
    if (!Number.isFinite(n) || (offered && !offered.gst.includes(String(n)))) problems.push('Choose a GST rate from the list.');
    else {
      gstRate = n;
      prefill.gstRate = n;
    }
  }

  const hsn = text(raw.hsn_code);
  let hsnCode: string | null = null;
  if (hsn) {
    if (!/^\d{4,8}$/.test(hsn)) problems.push('HSN code must be 4 to 8 digits.');
    else {
      hsnCode = hsn;
      prefill.hsnCode = hsn;
    }
  }

  const status = text(raw.status).toLowerCase();
  if (status !== 'active' && status !== 'inactive') problems.push('Choose Active or Inactive.');
  else prefill.active = status === 'active';

  if (problems.length > 0 || sellingPrice === null || purchasePrice === null || !category || (status !== 'active' && status !== 'inactive')) return { ok: false, problems, prefill };
  return { ok: true, value: { name, category, brand, sellingPrice, purchasePrice, gstRate, hsnCode, active: status === 'active' } };
}

/** What the update draft is asked to change: only fields the person changed from what they saw. */
export type EditDiff = {
  /** The input for the update draft (`description`, `category`, `brand`, `selling_price`, `purchase_price`, `gst_rate`, `hsn_code`, `is_active`). */
  changes: Record<string, unknown>;
  /** Fields the person emptied that cannot be emptied from here (a brand): said, not silently ignored. */
  notChanged: string[];
};

const same = (a: number | null, b: number | null) => a === b || (a !== null && b !== null && Math.abs(a - b) < 0.00005);

/**
 * The difference between the answer and what the person saw when the form opened. Measuring from what they saw (not from the
 * product's values now) means a change someone else made meanwhile is never undone by a field the person did not touch.
 */
export function diffFromBefore(answer: EditAnswer, before: EditBefore): EditDiff {
  const changes: Record<string, unknown> = {};
  const notChanged: string[] = [];
  if (answer.name !== before.name.trim()) changes.description = answer.name;
  if (answer.category !== before.category) changes.category = answer.category;
  if (answer.brand !== before.brand) {
    if (answer.brand) changes.brand = answer.brand;
    else notChanged.push('Brand: it can be changed here but not emptied. Change it on the Products page to remove it.');
  }
  if (!same(answer.sellingPrice, before.sellingPrice)) changes.selling_price = answer.sellingPrice;
  if (!same(answer.purchasePrice, before.purchasePrice)) changes.purchase_price = answer.purchasePrice;
  if (answer.gstRate !== null && !same(answer.gstRate, before.gstRate)) changes.gst_rate = answer.gstRate;
  if (answer.hsnCode !== null && answer.hsnCode !== before.hsnCode) changes.hsn_code = answer.hsnCode;
  if (answer.hsnCode === null && before.hsnCode) notChanged.push('HSN code: it can be changed here but not emptied. Change it on the Products page to remove it.');
  if (answer.active !== before.active) changes.is_active = answer.active;
  return { changes, notChanged };
}
