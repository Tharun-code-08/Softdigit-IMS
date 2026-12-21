/**
 * The support bot's read-only diagnostic tools: pure shapers and matching helpers, unit-tested without the database.
 * The service (support-diagnostics.service.ts) runs the queries and passes rows through these. Everything here only
 * shapes and trims; every query the service runs is scoped to the conversation's company and its shops.
 */

/** A tool's shaped result: sent to the model as JSON, trimmed to what helps an answer. */
export type ToolRows = Record<string, unknown>;

const clip = (text: unknown, max: number): string => {
  const value = text == null ? '' : String(text);
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
};
export { clip };

/** A document number as the customer may write it: trimmed, without spaces, case kept on the record's side. */
export function normalizeDocNo(raw: unknown): string {
  return clip(raw ?? '', 60).replace(/\s+/g, '').toUpperCase();
}

/** A decimal from Prisma as the model reads it; null and other non-numbers stay null (never 0, which would lie). */
export const toNum = (value: unknown): number | null => {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/** The first rows where a document number matches exactly (case- and space-insensitively). */
export function exactMatch<T extends Record<string, unknown>>(rows: T[], key: string, wanted: string): T[] {
  return rows.filter((row) => normalizeDocNo(row[key]) === wanted);
}

/** A purchase or sales order, or an invoice: what the model needs to explain its state. */
export type DocumentRow = {
  identifier: string;
  status: string;
  state?: string | null;
  date: string | null;
  dueDate?: string | null;
  shopName?: string | null;
  party?: string | null;
  total: number | null;
  taxTotal?: number | null;
  paid?: number | null;
  credited?: number | null;
  balance?: number | null;
  lineCount?: number;
  lines?: Array<{ code: string; description: string; quantity: number; uom: string; price: number }>;
  postedAt?: string | null;
  supplier?: string | null;
  linkedPurchaseOrder?: string | null;
};

/** An order or invoice line, for "why is this line missing/wrong". */
export type DocumentLine = { code: string; description: string; quantity: number; uom: string; price: number };

/** A document line, trimmed to the code, a short description and the numbers. */
export function lineOf(item: { product?: { productCode: string; description: string } | null; quantity?: unknown; uom?: unknown; purchaseRate?: unknown; rate?: unknown }): DocumentLine {
  return {
    code: clip(item.product?.productCode, 40),
    description: clip(item.product?.description, 60),
    quantity: toNum(item.quantity) ?? 0,
    uom: clip(item.uom, 20),
    price: toNum(item.purchaseRate ?? item.rate) ?? 0,
  };
}

/** A stock balance row, per shop: what is on hand, reserved and free. */
export function stockRow(summary: { shop?: { shopName: string } | null; currentStock?: unknown; reservedQty?: unknown; lastMovementAt?: Date | null }) {
  const current = toNum(summary.currentStock) ?? 0;
  const reserved = toNum(summary.reservedQty) ?? 0;
  return {
    shop: clip(summary.shop?.shopName, 60),
    onHand: current,
    reserved,
    available: Math.round((current - reserved) * 1000) / 1000,
    lastMovementAt: summary.lastMovementAt ? summary.lastMovementAt.toISOString().slice(0, 10) : null,
  };
}

/** One stock ledger movement, for working out why a product's quantity looks wrong. */
export function ledgerRow(row: {
  transactionType: string;
  transactionRef: string;
  transactionDate: Date;
  shop?: { shopName: string } | null;
  inQty: unknown;
  outQty: unknown;
  balanceQty: unknown;
  createdAt: Date;
}) {
  return {
    type: row.transactionType,
    reference: clip(row.transactionRef, 40),
    date: row.transactionDate.toISOString().slice(0, 10),
    shop: clip(row.shop?.shopName, 60),
    in: toNum(row.inQty) ?? 0,
    out: toNum(row.outQty) ?? 0,
    balance: toNum(row.balanceQty),
    recordedAt: row.createdAt.toISOString(),
  };
}

/** The company's shops, so the bot asks about real names instead of guessing. */
export function shopRow(shop: { shopName: string; isActive: boolean }) {
  return { name: clip(shop.shopName, 60), active: shop.isActive };
}

/** A member's access, for "a user cannot access the purchase module". Identity fields, not secret material. */
export function memberRow(membership: {
  role: { name: string; permissions: unknown } | null;
  status: string;
  defaultShop?: { shopName: string } | null;
  shopAccess?: Array<{ shop: { shopName: string } | null; shopId: string; role: { name: string } | null }>;
}) {
  const permissions = Array.isArray(membership.role?.permissions) ? (membership.role!.permissions as string[]) : [];
  return {
    role: membership.role?.name ?? null,
    membershipStatus: membership.status,
    homeShop: membership.defaultShop?.shopName ?? null,
    permissionsGranted: permissions.length,
    permissions: permissions.slice(0, 20),
    otherShopAccess: (membership.shopAccess ?? []).map((access) => ({
      shop: clip(access.shop?.shopName ?? access.shopId, 60),
      narrowedRole: access.role?.name ?? null,
    })),
  };
}

/** An integration and its syncs, trimmed; the vault references never leave the row. */
export function integrationRow(connection: {
  name: string;
  kind: string;
  lastTestOk: boolean | null;
  lastTestedAt: Date | null;
  lastTestDetail?: string | null;
  syncs?: Array<{ name: string; entity: string; enabled: boolean; lastRunAt: Date | null; lastDetail: string | null }>;
}) {
  return {
    name: clip(connection.name, 60),
    kind: connection.kind,
    lastTest: connection.lastTestOk === null || connection.lastTestedAt === null ? 'never tested' : `${connection.lastTestOk ? 'passed' : 'failed'} at ${connection.lastTestedAt.toISOString()}`,
    testDetail: connection.lastTestDetail ? clip(connection.lastTestDetail, 200) : null,
    syncs: (connection.syncs ?? []).map((sync) => ({
      name: clip(sync.name, 60),
      entity: sync.entity,
      enabled: sync.enabled,
      lastRunAt: sync.lastRunAt ? sync.lastRunAt.toISOString() : null,
      detail: sync.lastDetail ? clip(sync.lastDetail, 200) : null,
    })),
  };
}
