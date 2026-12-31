/**
 * The phone till's own logic (mobile 3.1, S1). The total always comes from the server's preview; these only shape the
 * request, split a payment exactly to the paisa, and work out the change handed back.
 */
import { PLANS_ON_WEBSITE } from '@/lib/plan-wording';

export type CartLine = { productId: string; label: string; uom: string; quantity: string; discount: string; /** Mobile 3.4: serials of a serial-numbered product. */ serials?: string[] };
export type TillLine = { productId: string; quantity: number; discountAmount?: number; serialNumbers?: string[] };
export type TillPayment = { method: string; amount: number };

const decimal = (value: string): number | null => {
  const text = value.trim().replace(/,/g, '');
  if (!text) return null;
  if (!/^\d+(\.\d+)?$/.test(text)) return Number.NaN;
  return Number(text);
};
const paise = (value: number) => Math.round(value * 100);

/** A payment method as people say it: CASH → Cash, UPI stays UPI, BANK_TRANSFER → Bank transfer. */
export function methodLabel(method: string): string {
  const m = method.trim();
  // Names a business typed ("HDFC Current") are kept as they are; only codes are reworded.
  if (!/^[A-Z][A-Z0-9_]*$/.test(m)) return m;
  if (['UPI', 'NEFT', 'RTGS', 'IMPS'].includes(m)) return m;
  const words = m.replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The methods a till takes: its own list, else the usual three. */
export function tillMethods(profileMethods: string[] | null | undefined): string[] {
  const own = (profileMethods ?? []).map((m) => m.trim().toUpperCase()).filter(Boolean);
  return own.length ? [...new Set(own)] : ['CASH', 'UPI', 'CARD'];
}

export function addToCart(cart: CartLine[], product: { id: string; productCode: string; description: string; uom: string }): CartLine[] {
  const existing = cart.find((l) => l.productId === product.id);
  if (existing) {
    return cart.map((l) => (l === existing ? { ...l, quantity: String((decimal(l.quantity) || 0) + 1) } : l));
  }
  return [...cart, { productId: product.id, label: `${product.productCode} — ${product.description}`, uom: product.uom, quantity: '1', discount: '' }];
}

/** The sale's lines, or the first problem to fix. Prices are never sent: the till charges the server's price. */
export function tillLines(cart: CartLine[]): { lines: TillLine[]; problem: null } | { lines: null; problem: string } {
  if (!cart.length) return { lines: null, problem: 'Scan or search a product to start the sale.' };
  const lines: TillLine[] = [];
  for (const line of cart) {
    const quantity = decimal(line.quantity);
    if (quantity === null || !Number.isFinite(quantity) || quantity <= 0) return { lines: null, problem: `${line.label}: enter a quantity greater than 0.` };
    const discount = decimal(line.discount);
    if (discount !== null && !Number.isFinite(discount)) return { lines: null, problem: `${line.label}: enter the discount as a number.` };
    lines.push({ productId: line.productId, quantity, ...(discount ? { discountAmount: discount } : {}) });
  }
  return { lines, problem: null };
}

/**
 * The payments for a total: all by one method, or split with a second method taking a typed part and the first the
 * rest. Exact to the paisa, as the server requires.
 */
export function tillPayments(total: string | number, first: string, split?: { method: string; amount: string } | null): { payments: TillPayment[]; problem: null } | { payments: null; problem: string } {
  const due = paise(Number(total));
  if (!(due > 0)) return { payments: null, problem: 'Nothing to collect.' };
  if (!split) return { payments: [{ method: first, amount: due / 100 }], problem: null };
  if (split.method === first) return { payments: null, problem: 'Choose two different ways to pay.' };
  const part = decimal(split.amount);
  if (part === null || !Number.isFinite(part) || part <= 0) return { payments: null, problem: `Enter how much is paid by ${split.method}.` };
  const second = paise(part);
  if (second >= due) return { payments: null, problem: `${split.method} covers the whole sale: take it by ${split.method} alone.` };
  return { payments: [{ method: first, amount: (due - second) / 100 }, { method: split.method, amount: second / 100 }], problem: null };
}

/** Change to hand back when more cash is received than the cash part; null while nothing (or too little) is typed. */
export function changeDue(cashPart: number, received: string): number | null {
  const given = decimal(received);
  if (given === null || !Number.isFinite(given)) return null;
  const back = paise(given) - paise(cashPart);
  return back >= 0 ? back / 100 : null;
}

/** Why the server refused the till, in plain words (a plan without the point of sale says where plans are bought). */
export function tillRefusal(error: unknown, fallback: string): string {
  const body = (error as { response?: { data?: { error?: { code?: string; message?: string }; code?: string; message?: string } } } | null)?.response?.data;
  const code = body?.error?.code ?? body?.code;
  if (code === 'PLAN_FEATURE_REQUIRED') return `The point of sale is part of the paid plans. ${PLANS_ON_WEBSITE}`;
  return body?.error?.message ?? (typeof body?.message === 'string' ? body.message : fallback);
}
