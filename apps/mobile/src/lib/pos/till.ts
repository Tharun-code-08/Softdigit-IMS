/**
 * The phone till's own logic. The total always comes from the server's preview; these only shape the
 * request, split a payment exactly to the paisa, and work out the change handed back.
 */
import { PLANS_ON_WEBSITE } from '@/lib/plan-wording';
import { addQuantity } from '@/lib/scan-add';

export type CartLine = { productId: string; label: string; uom: string; quantity: string; discount: string; /** Mobile 3.4: serials of a serial-numbered product. */ serials?: string[] };
export type TillLine = { productId: string; quantity: number; discountAmount?: number; serialNumbers?: string[] };
export type TillPayment = { method: string; amount: number; /** Slip or UPI number. */ reference?: string };

/** The till's cart and choices: what is kept while a sale is put together, and with a sale that was sent. */
export type TillDraft = {
  shopId: string;
  tillId: string;
  customer: { id: string; customerName: string } | null;
  /** Sell to the walk-in customer even though the till has another default customer. */
  walkIn: boolean;
  /** A walk-in buyer's name and mobile number, both optional, printed on the bill. */
  walkInName: string;
  walkInPhone: string;
  cart: CartLine[];
  method: string;
  split: { method: string; amount: string } | null;
  received: string;
  /** Slip or UPI numbers, by payment method. */
  references: Record<string, string>;
  /** When the person last changed the sale. Opening the till does not count. */
  editedAt?: number;
  /** An earlier version of the app charged this cart and got no answer. */
  unconfirmed?: boolean;
  /** The save key this cart was, or may have been, sent with. */
  key?: string;
};

export const emptySale = (d: TillDraft): boolean => d.cart.length === 0 && !d.customer && !d.walkInName?.trim() && !d.walkInPhone?.trim();

/**
 * The shop the till sells from: that of the cart for as long as the person may sell there, else the one they work in, else the first. Where
 * none is known yet the cart keeps its own.
 */
export function tillShop(cartShop: string, shops: readonly { id: string }[], workingShop: string): string {
  if (shops.length === 0) return cartShop;
  return [cartShop, workingShop].find((wanted) => shops.some(({ id }) => id === wanted)) ?? shops[0].id;
}

/** A set-aside sale as the cart again, under the key it was sent with (none: a new one), so it cannot be sold twice. */
export function putBackSale(form: TillDraft, key: string | undefined, now: number = Date.now()): TillDraft {
  const { key: _old, unconfirmed: _sent, ...sale } = form;
  return { ...sale, editedAt: now, ...(key ? { key } : {}) };
}

/**
 * The cart while a sale is held: the one on screen, or the held sale's own when there is none (signed out, or the kept
 * cart is over a week old), under the key it was sent with, so that a refused "Charge again" does not lose the sale.
 */
export const withHeldSale = (cart: TillDraft, held: TillDraft, key: string, now?: number): TillDraft => (emptySale(cart) ? putBackSale(held, key, now) : cart);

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

/** Adds a product; `quantity` is more than one when the scanned barcode was on a pack. */
export function addToCart(cart: CartLine[], product: { id: string; productCode: string; description: string; uom: string }, quantity = 1): CartLine[] {
  const existing = cart.find((l) => l.productId === product.id);
  if (existing) {
    return cart.map((l) => (l === existing ? { ...l, quantity: String(addQuantity(decimal(l.quantity) || 0, quantity)) } : l));
  }
  return [...cart, { productId: product.id, label: `${product.productCode} — ${product.description}`, uom: product.uom, quantity: String(quantity), discount: '' }];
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

/** The methods that are cash: CASH, and the cash-type modes of payment, as the server counts them. */
export function cashMethodNames(modes: readonly { name: string; type: string }[] | null | undefined): Set<string> {
  return new Set(['CASH', ...(modes ?? []).filter((m) => m.type === 'CASH').map((m) => m.name.trim().toUpperCase())]);
}

/** The payments with the slip or UPI number typed for each non-cash method. */
export function withReferences(payments: TillPayment[], references: Record<string, string>, cash: ReadonlySet<string>): TillPayment[] {
  return payments.map((payment) => {
    const reference = cash.has(payment.method) ? '' : (references[payment.method] ?? '').trim();
    return reference ? { ...payment, reference } : payment;
  });
}

export type CashTaken = {
  /** How much of the total is paid in cash. */
  cashPart: number;
  /** To hand back, once the cash received is typed. */
  change: number | null;
  /** What the buyer handed over against the whole bill (the other methods included), for the bill. */
  amountReceived: number | null;
  problem: string | null;
};

/** What the cash typed comes to. Nothing typed means exact money, and no amount goes on the bill. */
export function cashTaken(total: string | number, payments: readonly TillPayment[], cash: ReadonlySet<string>, received: string): CashTaken {
  const cashPaise = payments.filter((p) => cash.has(p.method)).reduce((sum, p) => sum + paise(p.amount), 0);
  const none: CashTaken = { cashPart: cashPaise / 100, change: null, amountReceived: null, problem: null };
  if (!cashPaise || !received.trim()) return none;
  const given = decimal(received);
  if (given === null || !Number.isFinite(given)) return { ...none, problem: 'Enter the cash received as a number.' };
  const back = paise(given) - cashPaise;
  if (back < 0) return { ...none, problem: `The cash received is less than the ${(cashPaise / 100).toFixed(2)} to be paid in cash.` };
  return { ...none, change: back / 100, amountReceived: (paise(Number(total)) + back) / 100 };
}

/** A sale not touched by the person for this long is dropped. Opening the till does not count. */
export const CART_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function cartExpired(editedAt: number | undefined, now: number = Date.now()): boolean {
  return typeof editedAt === 'number' && now - editedAt > CART_MAX_AGE_MS;
}

/** Guest houses sell from a canteen menu, which the phone does not have (`businessTemplate` of /me/config). */
export function isGuestHouse(config: unknown): boolean {
  return (config as { businessTemplate?: unknown } | null | undefined)?.businessTemplate === 'guest-house';
}

/** Why the server refused the till, in plain words (a plan without the point of sale says where plans are bought). */
export function tillRefusal(error: unknown, fallback: string): string {
  const body = (error as { response?: { data?: { error?: { code?: string; message?: string }; code?: string; message?: string } } } | null)?.response?.data;
  const code = body?.error?.code ?? body?.code;
  if (code === 'PLAN_FEATURE_REQUIRED') return `The point of sale is part of the paid plans. ${PLANS_ON_WEBSITE}`;
  return body?.error?.message ?? (typeof body?.message === 'string' ? body.message : fallback);
}
