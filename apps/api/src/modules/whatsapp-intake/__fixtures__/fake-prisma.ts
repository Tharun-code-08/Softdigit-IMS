import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';

/**
 * A small in-memory stand-in for the Prisma tables the engine touches, enough to run IntakeService end to end in a
 * unit test. Unique keys behave like the database (a duplicate insert throws P2002).
 */
type Row = Record<string, any>;

function duplicate(): never {
  throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' });
}

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (key === 'OR') return (cond as Row[]).some((c) => matches(row, c));
    const value = row[key];
    if (cond && typeof cond === 'object' && !(cond instanceof Date) && !Array.isArray(cond)) {
      if ('in' in cond) return (cond.in as unknown[]).includes(value);
      if ('notIn' in cond) return !(cond.notIn as unknown[]).includes(value);
      if ('not' in cond) return value !== cond.not;
      if ('gte' in cond) return value >= cond.gte;
      if ('gt' in cond) return value > cond.gt;
      if ('lt' in cond) return value < cond.lt;
      if ('path' in cond) return value?.[cond.path[0]] === cond.equals;
      return matches(value ?? {}, cond);
    }
    return value === cond;
  });
}

function table(uniques: string[][] = [], defaults: Row = {}) {
  const rows: Row[] = [];
  const keyOf = (where: Row): Row => {
    const [k, v] = Object.entries(where)[0];
    return v && typeof v === 'object' && !(v instanceof Date) ? v : { [k]: v };
  };
  const apply = (row: Row, data: Row) => {
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === 'object' && 'increment' in v) row[k] = (row[k] ?? 0) + (v as { increment: any }).increment;
      else if (v === Prisma.JsonNull) row[k] = null;
      else row[k] = v;
    }
    row.updatedAt = new Date(Date.now() + rows.indexOf(row));
    return row;
  };
  const api = {
    rows,
    create: async ({ data }: { data: Row }) => {
      const { events, ...rest } = data;
      const row: Row = { id: randomUUID(), createdAt: new Date(), updatedAt: new Date(), ...defaults, ...rest };
      for (const u of uniques) if (rows.some((r) => u.every((k) => r[k] === row[k]))) duplicate();
      rows.push(row);
      if (events?.create && api.onNested) await api.onNested(row, events.create);
      return { ...row };
    },
    findUnique: async ({ where }: { where: Row }) => {
      const found = rows.find((r) => matches(r, keyOf(where)));
      return found ? { ...found } : null;
    },
    findFirst: async ({ where }: { where?: Row } = {}) => {
      const found = rows.find((r) => matches(r, where));
      return found ? { ...found } : null;
    },
    findMany: async ({ where }: { where?: Row } = {}) => rows.filter((r) => matches(r, where)).map((r) => ({ ...r })),
    count: async ({ where }: { where?: Row } = {}) => rows.filter((r) => matches(r, where)).length,
    update: async ({ where, data }: { where: Row; data: Row }) => {
      const row = rows.find((r) => matches(r, keyOf(where)));
      if (!row) throw new Error('Record to update not found');
      return { ...apply(row, data) };
    },
    updateMany: async ({ where, data }: { where: Row; data: Row }) => {
      const hit = rows.filter((r) => matches(r, where));
      hit.forEach((r) => apply(r, data));
      return { count: hit.length };
    },
    upsert: async ({ where, create, update }: { where: Row; create: Row; update: Row }) => {
      const row = rows.find((r) => matches(r, keyOf(where)));
      if (row) return { ...apply(row, update) };
      return api.create({ data: create });
    },
    deleteMany: async ({ where }: { where: Row }) => {
      const before = rows.length;
      for (let i = rows.length - 1; i >= 0; i--) if (matches(rows[i], where)) rows.splice(i, 1);
      return { count: before - rows.length };
    },
    onNested: null as null | ((row: Row, nested: Row) => Promise<void>),
  };
  return api;
}

export function fakePrisma() {
  const prisma = {
    whatsAppIntakeSettings: table([['companyId']]),
    whatsAppIntakeSender: table([['companyId', 'phoneNumber']]),
    whatsAppIntakeSession: table([['channelKey', 'phoneNumber']]),
    whatsAppIntakeMessage: table([['waMessageId']]),
    // The schema's defaults.
    whatsAppIntakeDocument: table([['waMessageId']], { status: 'RECEIVED', docType: null, aiInputTokens: 0, aiOutputTokens: 0, aiCostMicros: BigInt(0), appliedRefs: null, matches: null, extracted: null, corrected: null }),
    whatsAppIntakeEvent: table(),
    whatsAppIntakeProductAlias: table([['companyId', 'supplierKey', 'aliasKey']]),
    shop: table(),
    supplier: table(),
    goodsReceiptItem: table(),
    paymentReceipt: table([], { reversedAt: null }),
    $transaction: async (ops: Array<Promise<unknown>>) => Promise.all(ops),
  };
  prisma.whatsAppIntakeDocument.onNested = async (row, nested) => {
    await prisma.whatsAppIntakeEvent.create({ data: { ...nested, documentId: row.id } });
  };
  return prisma;
}
export type FakePrisma = ReturnType<typeof fakePrisma>;
