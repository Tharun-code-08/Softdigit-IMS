import type { Prisma } from '@prisma/client';
import { assertIdempotentPayload, getIdempotentResult, lockIdempotencyKey, setIdempotentResult } from './idempotency';

/**
 * Creates that take a key only to answer a repeat with what the first send made. Their keys are the person's own, so a
 * repeat never gives anybody another person's record.
 */
export const KEYED_KINDS = [
  'customer',
  'product',
  'customer-return',
  'customer-refund',
  'damage-report',
  'stock-count',
  'payment-request',
  'approval-comment',
  'store-day',
  'crm-lead',
  'crm-deal',
  'crm-task',
  // What somebody does on a lead, a deal or a task that is there: a call, a note, a follow-up, a stage.
  'crm-step',
  // Kept under its key once the mail has gone (users/invitation-save.ts).
  'user-invite',
  'cash-expense',
] as const;
export type KeyedKind = (typeof KEYED_KINDS)[number];

type Person = { id: string; companyId: string | null };
/** Where one key of one person is remembered. Absent without a key: the create then runs as it always did. */
export type SaveSlot = { key: string; scope: string; userId: string };

const keyedScope = (kind: KeyedKind, companyId: string, userId: string) => `${kind}:create:company:${companyId}:user:${userId}`;

export function saveSlot(kind: KeyedKind, user: Person, rawKey?: string | null): SaveSlot | undefined {
  const key = rawKey?.trim();
  return key && user.companyId ? { key, scope: keyedScope(kind, user.companyId, user.id), userId: user.id } : undefined;
}

/**
 * The record an earlier send with this key made, if any. With a `fingerprint` (requestFingerprint), a key that was sent
 * with other contents is refused: for money, where the person has to know that what they sent now was not saved.
 */
export async function savedId(tx: Prisma.TransactionClient, slot: SaveSlot | undefined, fingerprint?: string): Promise<string | null> {
  if (!slot) return null;
  const saved = await getIdempotentResult<{ id: string; fingerprint?: string }>(tx, slot.key, slot.scope);
  if (fingerprint) assertIdempotentPayload(saved, fingerprint);
  return saved?.id ?? null;
}

/**
 * Inside the creating transaction: two sends with one key run one after the other, and the second finds the record of
 * the first.
 */
export async function holdSave(tx: Prisma.TransactionClient, slot: SaveSlot | undefined, fingerprint?: string): Promise<string | null> {
  if (!slot) return null;
  await lockIdempotencyKey(tx, slot.key, slot.scope);
  return savedId(tx, slot, fingerprint);
}

/** Inside the same transaction, once the record is there. */
export async function rememberSave(tx: Prisma.TransactionClient, slot: SaveSlot | undefined, id: string, fingerprint?: string): Promise<void> {
  if (slot) await setIdempotentResult(tx, slot.key, { id, ...(fingerprint ? { fingerprint } : {}) }, slot.userId, slot.scope);
}

/**
 * Runs `create` unless the key already made its record. The key is looked up before anything is checked, as a check
 * could refuse a repeat for the very record it made (a name or a code now taken, a limit now reached). A create that
 * fails is looked up once more: another send of the same key may have got there first.
 */
export async function replayOr<T>(find: () => Promise<T | null>, create: () => Promise<T>): Promise<T> {
  const made = await find();
  if (made) return made;
  try {
    return await create();
  } catch (error) {
    const twin = await find();
    if (twin) return twin;
    throw error;
  }
}

export type SavedAs = { kind: string; field: string; stored: string };

/**
 * Every way a create stores its key, for one person's key: what `GET /saves/:key` looks under. A create that takes a
 * key belongs here, spelled exactly as it stores it.
 */
export function savedKeys(user: Person & { shopId: string | null }, key: string): SavedAs[] {
  const company = user.companyId;
  const tenant = company ? `company:${company}` : user.shopId ? `shop:${user.shopId}` : 'global';
  const own = company ? `company:${company}` : `user:${user.id}`;
  const list: SavedAs[] = [
    { kind: 'invoice', field: 'invoiceId', stored: `${tenant}:invoice:create:${key}` },
    { kind: 'sales-order', field: 'soId', stored: `${tenant}:so:create:${key}` },
    { kind: 'purchase-order', field: 'poId', stored: `${tenant}:po:create:${key}` },
    { kind: 'goods-receipt', field: 'grId', stored: `${tenant}:gr:create:${key}` },
    { kind: 'stock-transfer', field: 'stId', stored: `${tenant}:st:create:${key}` },
    // The id of a till sale is that of its bill.
    { kind: 'till-sale', field: 'invoiceId', stored: `${tenant}:pos:sale:${key}` },
    { kind: 'goods-issue', field: 'goodsIssueId', stored: `${own}:goods-issue:create:${key}` },
    { kind: 'goods-issue-return', field: 'goodsIssueReturnId', stored: `${own}:goods-issue-return:create:${key}` },
    { kind: 'payment', field: 'paymentId', stored: `payment:create:${own}:${key}` },
    { kind: 'supplier-payment', field: 'paymentId', stored: `supplier-payment:create:${own}:${key}` },
  ];
  if (!company) return list;
  const under = (kind: string, field: string, prefix: string): SavedAs => ({ kind, field, stored: `${prefix}:company:${company}:${key}` });
  return [
    ...list,
    under('credit-note', 'creditNoteId', 'credit-note:create'),
    under('delivery-note', 'deliveryNoteId', 'delivery-note:create'),
    under('eway-bill', 'ewayBillId', 'eway-bill:createFromInvoice'),
    under('eway-bill', 'ewayBillId', 'eway-bill:createFromDeliveryNote'),
    under('material-request', 'materialRequestId', 'material-request:create'),
    under('supplier-return', 'supplierReturnId', 'supplier-return:create'),
    under('sales-quotation', 'quotationId', 'sales-quotation:create'),
    under('supplier-bill', 'billId', 'supplier-bill:create'),
    under('supplier-bill', 'billId', 'supplier-bill:from-gr'),
    under('supplier', 'supplierId', 'supplier:create'),
    ...KEYED_KINDS.map((kind) => ({ kind, field: 'id', stored: `${keyedScope(kind, company, user.id)}:${key}` })),
  ];
}
