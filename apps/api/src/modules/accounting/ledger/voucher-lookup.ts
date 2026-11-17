import { GlPartyType, Prisma } from '@prisma/client';
import { REPOST_PREFIX, type ResolvedLine } from '../posting/document-voucher.service';

/**
 * Finding a document's voucher and reading its lines (apps plan S10; moved out of
 * ledger-repost.service.ts so the voucher lookup API and reposting share them).
 */

type Db = Prisma.TransactionClient;

export type DescribedLine = { account: { id: string; code: string; name: string }; shop: string | null; party: string | null; debit: string; credit: string };

/** The voucher that stands for a document: its latest POST or REPOST that is not reversed and reverses nothing. */
export async function liveVoucher(db: Db, companyId: string, sourceType: string, sourceId: string) {
  const vouchers = await db.glVoucher.findMany({
    where: { companyId, sourceType, sourceId, OR: [{ sourceEvent: 'POST' }, { sourceEvent: { startsWith: REPOST_PREFIX } }], reversesVoucherId: null, reversal: { is: null } },
    orderBy: { createdAt: 'desc' },
    select: { id: true, sourceEvent: true },
    take: 1,
  });
  return vouchers[0] ?? null;
}

/** A voucher's lines, described and netted. */
export async function voucherLines(db: Db, companyId: string, voucherId: string): Promise<DescribedLine[]> {
  const entries = await db.glEntry.findMany({ where: { companyId, voucherId }, select: { accountId: true, shopId: true, partyType: true, partyId: true, debit: true, credit: true } });
  return describeLines(
    db,
    companyId,
    entries.map((e) => ({ accountId: e.accountId, shopId: e.shopId ?? '', partyType: e.partyType, partyId: e.partyId, amount: new Prisma.Decimal(e.debit).sub(e.credit) })),
  );
}

/** Lines with their account, shop and party named, netted per account, shop and party, in account-code order. */
export async function describeLines(db: Db, companyId: string, lines: Pick<ResolvedLine, 'accountId' | 'shopId' | 'partyType' | 'partyId' | 'amount'>[]): Promise<DescribedLine[]> {
  const net = new Map<string, (typeof lines)[number]>();
  for (const l of lines) {
    const key = `${l.accountId}:${l.shopId}:${l.partyType ?? ''}:${l.partyId ?? ''}`;
    const cur = net.get(key);
    net.set(key, cur ? { ...cur, amount: cur.amount.add(l.amount) } : { ...l, amount: new Prisma.Decimal(l.amount) });
  }
  const kept = [...net.values()].filter((l) => !l.amount.eq(0));
  const [accounts, shops, customers, suppliers] = await Promise.all([
    db.glAccount.findMany({ where: { companyId, id: { in: kept.map((l) => l.accountId) } }, select: { id: true, code: true, name: true } }),
    db.shop.findMany({ where: { companyId, id: { in: kept.map((l) => l.shopId).filter(Boolean) } }, select: { id: true, shopName: true } }),
    db.customer.findMany({ where: { id: { in: kept.filter((l) => l.partyType === GlPartyType.CUSTOMER).map((l) => l.partyId!) } }, select: { id: true, customerName: true } }),
    db.supplier.findMany({ where: { id: { in: kept.filter((l) => l.partyType === GlPartyType.SUPPLIER).map((l) => l.partyId!) } }, select: { id: true, supplierName: true } }),
  ]);
  const account = new Map(accounts.map((a) => [a.id, a]));
  const shop = new Map(shops.map((s) => [s.id, s.shopName]));
  const party = new Map([...customers.map((c) => [c.id, c.customerName] as const), ...suppliers.map((s) => [s.id, s.supplierName] as const)]);
  return kept
    .map((l) => ({
      account: account.get(l.accountId) ?? { id: l.accountId, code: '?', name: 'Unknown account' },
      shop: l.shopId ? (shop.get(l.shopId) ?? null) : null,
      party: l.partyId ? (party.get(l.partyId) ?? null) : null,
      debit: l.amount.gt(0) ? l.amount.toFixed(2) : '0.00',
      credit: l.amount.lt(0) ? l.amount.neg().toFixed(2) : '0.00',
    }))
    .sort((a, b) => a.account.code.localeCompare(b.account.code, undefined, { numeric: true }) || (a.shop ?? '').localeCompare(b.shop ?? '') || (a.party ?? '').localeCompare(b.party ?? ''));
}
