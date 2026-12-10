import { Prisma } from '@prisma/client';
import { BusinessMailService } from './business-mail.service';

/**
 * An in-memory stand-in for the `document_email_outbox` table, for specs: enough of Prisma's where
 * and data syntax (equality, in, not, lt, gte, OR, increment) to run the claim, idempotency and
 * retry logic for real, including the unique (company, idempotency key) rule.
 */
type Row = Record<string, any>;

function test(value: any, cond: any): boolean {
  if (cond instanceof Date) return value instanceof Date && value.getTime() === cond.getTime();
  if (cond !== null && typeof cond === 'object' && !(cond instanceof Date) && !Array.isArray(cond)) {
    if ('in' in cond) return cond.in.includes(value);
    if ('not' in cond) return cond.not === null ? value !== null && value !== undefined : value !== cond.not;
    if ('lt' in cond) return value != null && value < cond.lt;
    if ('gte' in cond) return value != null && value >= cond.gte;
    if ('lte' in cond) return value != null && value <= cond.lte;
    if ('contains' in cond) {
      if (typeof value !== 'string') return false;
      return cond.mode === 'insensitive' ? value.toLowerCase().includes(String(cond.contains).toLowerCase()) : value.includes(cond.contains);
    }
    if ('startsWith' in cond) return typeof value === 'string' && value.startsWith(cond.startsWith);
    // A JSON path filter: { path: ['fp'], equals: 'x' }.
    if ('path' in cond) return (cond.path as string[]).reduce((v: any, k) => v?.[k], value) === cond.equals;
    return false;
  }
  return (value ?? null) === (cond ?? null);
}

export function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (key === 'OR') return (cond as Row[]).some((w) => matches(row, w));
    if (key === 'AND') return (cond as Row[]).every((w) => matches(row, w));
    if (key === 'NOT') return !matches(row, cond as Row);
    return test(row[key], cond);
  });
}

function apply(row: Row, data: Row) {
  for (const [key, value] of Object.entries(data)) {
    if (value !== null && typeof value === 'object' && !(value instanceof Date) && !Array.isArray(value) && 'increment' in value) {
      row[key] = (row[key] ?? 0) + (value as { increment: number }).increment;
    } else {
      row[key] = value;
    }
  }
  row.updatedAt = new Date();
}

export class FakeOutbox {
  rows: Row[] = [];
  private seq = 0;

  create = jest.fn(async ({ data }: { data: Row }) => {
    if (data.idempotencyKey && this.rows.some((r) => r.companyId === data.companyId && r.idempotencyKey === data.idempotencyKey)) {
      throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'test' });
    }
    const row: Row = {
      id: `ob-${(this.seq += 1)}`,
      entityId: null,
      shopId: null,
      attachmentFilename: null,
      attempts: 0,
      retryCount: 0,
      lastError: null,
      failureCode: null,
      nextRetryAt: null,
      sentAt: null,
      sentById: null,
      messageId: null,
      providerMessageId: null,
      deliveredAt: null,
      senderMode: null,
      cc: [],
      bcc: [],
      subject: null,
      bodyText: null,
      bodyHtml: null,
      processingAt: null,
      idempotencyKey: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...data,
    };
    this.rows.push(row);
    return { ...row };
  });
  findUnique = jest.fn(async ({ where }: { where: Row }) => {
    const row = this.rows.find((r) => matches(r, where));
    return row ? { ...row } : null;
  });
  findFirst = jest.fn(async ({ where, orderBy }: { where?: Row; orderBy?: Row }) => {
    let found = this.rows.filter((r) => matches(r, where));
    if (orderBy?.createdAt === 'desc') found = [...found].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return found[0] ? { ...found[0] } : null;
  });
  findMany = jest.fn(async ({ where, take, orderBy }: { where?: Row; take?: number; orderBy?: Row | Row[]; select?: unknown }) => {
    let found = this.rows.filter((r) => matches(r, where));
    const order = Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : [];
    if (order.length) {
      found = [...found].sort((a, b) => {
        for (const o of order) {
          const [key, dir] = Object.entries(o)[0] as [string, 'asc' | 'desc'];
          const x = a[key] instanceof Date ? a[key].getTime() : a[key];
          const y = b[key] instanceof Date ? b[key].getTime() : b[key];
          if (x === y) continue;
          return (x < y ? -1 : 1) * (dir === 'desc' ? -1 : 1);
        }
        return 0;
      });
    }
    return found.slice(0, take ?? 1000).map((r) => ({ ...r }));
  });
  groupBy = jest.fn(async ({ by, where }: { by: string[]; where?: Row }) => {
    const seen = new Map<string, Row>();
    for (const r of this.rows.filter((row) => matches(row, where))) seen.set(by.map((k) => r[k]).join('|'), Object.fromEntries(by.map((k) => [k, r[k]])));
    return [...seen.values()].map((g) => ({ ...g, _count: { _all: this.rows.filter((row) => by.every((k) => row[k] === g[k])).length } }));
  });
  update = jest.fn(async ({ where, data }: { where: Row; data: Row }) => {
    const row = this.rows.find((r) => matches(r, where));
    if (!row) throw new Error('Record not found');
    apply(row, data);
    return { ...row };
  });
  updateMany = jest.fn(async ({ where, data }: { where?: Row; data: Row }) => {
    const found = this.rows.filter((r) => matches(r, where));
    found.forEach((r) => apply(r, data));
    return { count: found.length };
  });
  deleteMany = jest.fn(async ({ where }: { where?: Row }) => {
    const before = this.rows.length;
    this.rows = this.rows.filter((r) => !matches(r, where));
    return { count: before - this.rows.length };
  });
  count = jest.fn(async ({ where }: { where?: Row } = {}) => this.rows.filter((r) => matches(r, where)).length);

  /** The one row, by id. */
  get(id: string): Row {
    const row = this.rows.find((r) => r.id === id);
    if (!row) throw new Error(`no row ${id}`);
    return row;
  }
}

/**
 * A real BusinessMailService over an in-memory outbox, for specs of the services that send through
 * it. Its `mail.sendTenantMail` is whatever the spec's mail double does.
 */
export function makeBusinessMail(mail: { sendTenantMail: unknown }, opts: { suppressed?: string[] } = {}) {
  const outbox = new FakeOutbox();
  const suppressed = opts.suppressed ?? [];
  const prisma = {
    documentEmailOutbox: outbox,
    companyEmailSuppression: {
      findMany: jest.fn(async ({ where }: any) => where.email.in.filter((e: string) => suppressed.includes(e)).map((email: string) => ({ email }))),
    },
    emailDeliveryLog: { createMany: jest.fn().mockResolvedValue({ count: 1 }) },
  };
  const queue = { add: jest.fn().mockResolvedValue(undefined) };
  const businessMail = new BusinessMailService(prisma as never, mail as never, queue as never);
  return { businessMail, outbox, queue, prisma };
}
