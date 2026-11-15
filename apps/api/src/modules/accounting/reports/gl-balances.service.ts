import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { lockBooksConfig } from '../core/books-guards';

const ZERO = new Prisma.Decimal(0);
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Debit and credit totals of one account through a date. */
export type AccountTotals = { debit: Prisma.Decimal; credit: Prisma.Decimal };
export const NO_TOTALS: AccountTotals = { debit: ZERO, credit: ZERO };

/**
 * Account balances for reports, read from monthly snapshots plus the ledger
 * lines above the snapshot watermark.
 *
 * Ledger lines never change once written, so a snapshot of lines up to sequence
 * W stays right forever; a line posted later (even back-dated) has a higher
 * sequence and is read live. Snapshots are rebuilt under the exclusive books
 * lock, which waits for every posting in flight (postings hold the shared lock
 * until they commit), so no line at or below W can still appear afterwards.
 */
@Injectable()
export class GlBalancesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Folds the lines posted since the last rebuild into the snapshots and moves
   * the watermark. Rewrites only the company's snapshot rows (accounts × shops ×
   * months), reading only the new lines.
   */
  async refresh(companyId: string): Promise<{ throughSeq: string; rows: number }> {
    return this.prisma.$transaction(
      async (tx) => {
        await lockBooksConfig(tx, companyId);
        const [state] = await tx.$queryRaw<{ through: bigint; latest: bigint | null }[]>(Prisma.sql`
          SELECT coalesce((SELECT through_seq FROM gl_snapshot_watermarks WHERE company_id = ${companyId}::uuid), 0)::bigint AS through,
                 (SELECT max(e.seq) FROM gl_entries e WHERE e.company_id = ${companyId}::uuid) AS latest`);
        const latest = state.latest ?? state.through;
        if (latest <= state.through) return { throughSeq: state.through.toString(), rows: 0 };

        const rows = await tx.$executeRaw(Prisma.sql`
          WITH old AS (
            DELETE FROM gl_balance_snapshots WHERE company_id = ${companyId}::uuid
            RETURNING account_id, shop_id, month, debit, credit
          ), fresh AS (
            SELECT account_id, shop_id, date_trunc('month', posting_date)::date AS month, sum(debit) AS debit, sum(credit) AS credit
            FROM gl_entries
            WHERE company_id = ${companyId}::uuid AND seq > ${state.through} AND seq <= ${latest}
            GROUP BY 1, 2, 3
          )
          INSERT INTO gl_balance_snapshots (company_id, account_id, shop_id, month, debit, credit)
          SELECT ${companyId}::uuid, account_id, shop_id, month, sum(debit), sum(credit)
          FROM (SELECT * FROM old UNION ALL SELECT * FROM fresh) merged
          GROUP BY account_id, shop_id, month`);
        await tx.$executeRaw(Prisma.sql`
          INSERT INTO gl_snapshot_watermarks (company_id, through_seq, built_at) VALUES (${companyId}::uuid, ${latest}, now())
          ON CONFLICT (company_id) DO UPDATE SET through_seq = EXCLUDED.through_seq, built_at = EXCLUDED.built_at`);
        return { throughSeq: latest.toString(), rows };
      },
      { timeout: 120_000 },
    );
  }

  /**
   * Each account's debit and credit totals over every line dated on or before
   * `through`, optionally for one shop. Full months come from the snapshots;
   * the part-month at the end and every line above the watermark come from the
   * ledger. One statement, so it reads the snapshots and the watermark together.
   */
  /**
   * The year-end closing vouchers' totals per account dated within the range (6.3): the profit and loss and cash
   * flow take them out, so a closed year still shows its profit and the move to equity is not a cash item.
   */
  async yearEndTotals(companyId: string, from: Date, to: Date, shopId?: string): Promise<Map<string, AccountTotals>> {
    const shopLine = shopId ? Prisma.sql`AND e.shop_id = ${shopId}::uuid` : Prisma.empty;
    const rows = await this.prisma.$queryRaw<{ account_id: string; debit: Prisma.Decimal; credit: Prisma.Decimal }[]>(Prisma.sql`
      SELECT e.account_id, sum(e.debit) AS debit, sum(e.credit) AS credit
      FROM gl_entries e
      JOIN gl_vouchers v ON v.id = e.voucher_id
      WHERE e.company_id = ${companyId}::uuid
        AND v.voucher_type = 'PERIOD_CLOSING'
        AND e.posting_date BETWEEN ${iso(from)}::date AND ${iso(to)}::date
        ${shopLine}
      GROUP BY e.account_id`);
    return new Map(rows.map((r) => [r.account_id, { debit: new Prisma.Decimal(r.debit), credit: new Prisma.Decimal(r.credit) }]));
  }

  async totalsThrough(companyId: string, through: Date, shopId?: string): Promise<Map<string, AccountTotals>> {
    const date = iso(through);
    const shopSnap = shopId ? Prisma.sql`AND s.shop_id = ${shopId}::uuid` : Prisma.empty;
    const shopLine = shopId ? Prisma.sql`AND e.shop_id = ${shopId}::uuid` : Prisma.empty;
    const rows = await this.prisma.$queryRaw<{ account_id: string; debit: Prisma.Decimal; credit: Prisma.Decimal }[]>(Prisma.sql`
      WITH mark AS (
        SELECT coalesce((SELECT through_seq FROM gl_snapshot_watermarks WHERE company_id = ${companyId}::uuid), 0) AS seq,
               date_trunc('month', ${date}::date + 1)::date AS part_start
      )
      SELECT account_id, sum(debit) AS debit, sum(credit) AS credit FROM (
        SELECT s.account_id, s.debit, s.credit
        FROM gl_balance_snapshots s, mark
        WHERE s.company_id = ${companyId}::uuid AND s.month < mark.part_start ${shopSnap}
        UNION ALL
        SELECT e.account_id, e.debit, e.credit
        FROM gl_entries e, mark
        WHERE e.company_id = ${companyId}::uuid AND e.posting_date <= ${date}::date
          AND (e.seq > mark.seq OR e.posting_date >= mark.part_start) ${shopLine}
      ) lines
      GROUP BY account_id`);
    return new Map(rows.map((r) => [r.account_id, { debit: new Prisma.Decimal(r.debit), credit: new Prisma.Decimal(r.credit) }]));
  }
}

/** An account's debit-positive balance from a totals map. */
/** Account totals after taking out the year-end closing vouchers (and their reversals) dated within the range. */
export function withoutYearEnd(totals: Map<string, AccountTotals>, yearEnd: Map<string, AccountTotals>): Map<string, AccountTotals> {
  if (!yearEnd.size) return totals;
  const out = new Map(totals);
  for (const [accountId, y] of yearEnd) {
    const t = out.get(accountId) ?? NO_TOTALS;
    out.set(accountId, { debit: t.debit.sub(y.debit), credit: t.credit.sub(y.credit) });
  }
  return out;
}

export function balanceOf(totals: Map<string, AccountTotals>, accountId: string): Prisma.Decimal {
  const t = totals.get(accountId) ?? NO_TOTALS;
  return t.debit.sub(t.credit);
}
