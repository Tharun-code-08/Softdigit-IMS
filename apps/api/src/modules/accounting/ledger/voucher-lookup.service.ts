import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { liveVoucher, voucherLines, type DescribedLine } from './voucher-lookup';

const iso = (d: Date) => d.toISOString().slice(0, 10);

export type VoucherSummary = {
  id: string;
  voucherType: string;
  sourceEvent: string;
  reference: string | null;
  postingDate: string;
  description: string | null;
  /** The voucher this one reverses, and the one that reversed it. */
  reversesVoucherId: string | null;
  reversedByVoucherId: string | null;
};
export type DocumentVouchers = {
  sourceType: string;
  sourceId: string;
  /** The voucher that stands for the document now, with its lines; null when it posts nothing. */
  live: (VoucherSummary & { lines: DescribedLine[] }) | null;
  /** Every voucher the document has posted, oldest first (posts, reversals, reposts). */
  vouchers: VoucherSummary[];
};

/**
 * A document's vouchers (apps plan S10): the one that stands, with its lines, and its
 * history. Feeds the Ledger tab of the document pages (S11).
 */
@Injectable()
export class VoucherLookupService {
  constructor(private readonly prisma: PrismaService) {}

  async forDocument(companyId: string, sourceType: string, sourceId: string): Promise<DocumentVouchers> {
    const type = sourceType.trim().toUpperCase();
    const rows = await this.prisma.glVoucher.findMany({
      where: { companyId, sourceType: type, sourceId },
      orderBy: [{ seq: 'asc' }],
      select: { id: true, voucherType: true, sourceEvent: true, reference: true, postingDate: true, description: true, reversesVoucherId: true, reversal: { select: { id: true } } },
    });
    const vouchers: VoucherSummary[] = rows.map((v) => ({
      id: v.id,
      voucherType: v.voucherType,
      sourceEvent: v.sourceEvent,
      reference: v.reference,
      postingDate: iso(v.postingDate),
      description: v.description,
      reversesVoucherId: v.reversesVoucherId,
      reversedByVoucherId: v.reversal?.id ?? null,
    }));
    const stands = await liveVoucher(this.prisma as never, companyId, type, sourceId);
    const summary = stands ? vouchers.find((v) => v.id === stands.id) : undefined;
    const live = summary ? { ...summary, lines: await voucherLines(this.prisma as never, companyId, summary.id) } : null;
    return { sourceType: type, sourceId, live, vouchers };
  }
}
