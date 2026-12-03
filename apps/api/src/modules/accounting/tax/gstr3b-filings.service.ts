import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../../common/utils/business-date';
import { isValidGstin } from '../../../common/utils/gstin';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { GstRegistersService, type ItcSource } from './gst-registers.service';
import { monthName } from './gstr2b';
import { noTax, type Tax } from './gstr2b-itc';
import { addTax, type FiledLine, reclaimLedger } from './gstr3b-reclaims';
import { previousMonth } from './gstr3b-reclaims.service';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const month = (d: Date) => iso(d).slice(0, 7);
const fixed = (t: Tax) => ({ igst: t.igst.toFixed(2), cgst: t.cgst.toFixed(2), sgst: t.sgst.toFixed(2), cess: t.cess.toFixed(2) });
const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

export type MarkFiledInput = { month: string; registrationId?: string; itc?: ItcSource; filedOn: string; arn?: string };

/**
 * Marking a GSTIN's GSTR-3B as filed (accounting roadmap 2, slice 9.7), undoing the latest, and the reclaim ledger.
 *
 * Marking a month as filed records when it was filed, its ARN, table 4 as shown, and document by document what it
 * reversed under 4(B)(2) that may be taken back later and what it took back under 4(D)(1); a later month's GSTR-3B
 * takes back from those records, so nothing is taken back twice. Months are marked in order, as the portal files them.
 */
@Injectable()
export class Gstr3bFilingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registers: GstRegistersService,
    private readonly audit: AuditService,
  ) {}

  async markFiled(user: RequestUser, companyId: string, input: MarkFiledInput) {
    const { scope, gstin } = await this.registers.returnScope(companyId, { month: input.month, registrationId: input.registrationId }, 'GSTR-3B');
    const period = new Date(`${input.month}-01T00:00:00.000Z`);
    const filedOn = new Date(`${input.filedOn.slice(0, 10)}T00:00:00.000Z`);
    const monthEnd = new Date(Date.UTC(period.getUTCFullYear(), period.getUTCMonth() + 1, 0));
    if (Number.isNaN(filedOn.getTime())) throw new BadRequestException('The filing date is not a date');
    if (filedOn <= monthEnd) throw new BadRequestException(`GSTR-3B for ${monthName(input.month)} can be filed only after the month ends`);
    if (filedOn > (await this.today(companyId))) throw new BadRequestException('The filing date is in the future');
    const arn = input.arn?.trim().toUpperCase() || null;

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          // One GSTIN's filings change one at a time: a month marked, or the latest undone, waits for the other.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`gstr3b:${companyId}:${gstin}`}, 0))`;
          const filings = await tx.gstr3bFiling.findMany({ where: { companyId, gstin }, select: { period: true }, orderBy: { period: 'desc' } });
          if (filings.some((f) => month(f.period) === input.month)) {
            throw new ConflictException({ code: 'GSTR3B_ALREADY_FILED', message: `GSTR-3B for ${monthName(input.month)} (${gstin}) is already marked as filed` });
          }
          const latest = filings[0] ? month(filings[0].period) : null;
          if (latest && latest > input.month) {
            throw new BadRequestException(`${monthName(latest)} is already marked as filed. Months are filed in order: undo the later months first`);
          }
          if (latest && latest !== previousMonth(input.month)) {
            throw new BadRequestException(`Mark ${monthName(previousMonth(input.month))} as filed first: months are filed in order, and what each took back decides what the next may`);
          }
          const detail = await this.registers.gstr3bDetail(companyId, { ...scope, itc: input.itc });
          const report = detail.report;
          const lines = [
            ...detail.reversals.map((r) => ({ kind: 'REVERSED', reason: r.reason, sourcePeriod: period, documentKey: r.key, label: r.label, ...r.tax })),
            ...detail.reclaims.map((r) => ({ kind: 'RECLAIMED', reason: r.reason, sourcePeriod: new Date(`${r.sourceMonth}-01T00:00:00.000Z`), documentKey: r.documentKey, label: r.label, ...r.reclaimed })),
          ];
          const filing = await tx.gstr3bFiling.create({
            data: {
              companyId,
              gstin,
              period,
              filedOn,
              arn,
              itcSource: report.itcSource,
              table4: report.itc as unknown as Prisma.InputJsonValue,
              createdById: user.id,
              lines: { create: lines.map((l) => ({ ...l, companyId })) },
            },
            select: { id: true },
          });
          const reversed = detail.reversals.reduce((t, r) => addTax(t, r.tax), noTax());
          const reclaimed = detail.reclaims.reduce((t, r) => addTax(t, r.reclaimed), noTax());
          await this.audit.logTenant(
            user,
            {
              action: AuditAction.CREATE,
              entityType: 'GSTR3B_FILING',
              entityId: filing.id,
              newValues: { gstin, month: input.month, filedOn: iso(filedOn), arn, itcSource: report.itcSource, net: report.itc.net, reversed: fixed(reversed), reclaimed: fixed(reclaimed), documentsReversed: detail.reversals.length, documentsReclaimed: detail.reclaims.length },
            },
            tx,
          );
          return { id: filing.id, gstin, month: input.month, filedOn: iso(filedOn), arn, itcSource: report.itcSource, reversed: { ...fixed(reversed), documents: detail.reversals.length }, reclaimed: { ...fixed(reclaimed), documents: detail.reclaims.length } };
        },
        { timeout: 120_000, maxWait: 10_000 },
      );
    } catch (error) {
      if (isUnique(error)) throw new ConflictException({ code: 'GSTR3B_ALREADY_FILED', message: `GSTR-3B for ${monthName(input.month)} (${gstin}) was marked as filed at the same moment` });
      throw error;
    }
  }

  /** Undoes the GSTIN's latest filed month: its records go, and the audit log keeps what they held and why. */
  async undo(user: RequestUser, companyId: string, id: string, reason: string) {
    const found = await this.prisma.gstr3bFiling.findFirst({ where: { id, companyId }, select: { gstin: true } });
    if (!found) throw new NotFoundException('Filing not found');
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`gstr3b:${companyId}:${found.gstin}`}, 0))`;
      const filing = await tx.gstr3bFiling.findFirst({ where: { id, companyId }, include: { lines: true } });
      if (!filing) throw new NotFoundException('Filing not found');
      const latest = await tx.gstr3bFiling.findFirst({ where: { companyId, gstin: filing.gstin }, orderBy: { period: 'desc' }, select: { id: true, period: true } });
      if (latest && latest.id !== filing.id) {
        throw new BadRequestException(`Only the latest filed month can be undone: undo ${monthName(month(latest.period))} first`);
      }
      await tx.gstr3bFiling.delete({ where: { id: filing.id } });
      const sum = (kind: string) => filing.lines.filter((l) => l.kind === kind).reduce((t, l) => addTax(t, { igst: l.igst, cgst: l.cgst, sgst: l.sgst, cess: l.cess }), noTax());
      await this.audit.logTenant(
        user,
        {
          action: AuditAction.DELETE,
          entityType: 'GSTR3B_FILING',
          entityId: filing.id,
          oldValues: {
            gstin: filing.gstin,
            month: month(filing.period),
            filedOn: iso(filing.filedOn),
            arn: filing.arn,
            itcSource: filing.itcSource,
            table4: filing.table4,
            reversed: fixed(sum('REVERSED')),
            reclaimed: fixed(sum('RECLAIMED')),
            lines: filing.lines.map((l) => ({ kind: l.kind, reason: l.reason, month: month(l.sourcePeriod), document: l.label, igst: l.igst.toFixed(2), cgst: l.cgst.toFixed(2), sgst: l.sgst.toFixed(2), cess: l.cess.toFixed(2) })),
          },
          newValues: { undone: true, reason: reason.trim() },
        },
        tx,
      );
      return { id: filing.id, gstin: filing.gstin, month: month(filing.period), undone: true };
    });
  }

  /** The reclaim ledger of each GSTIN (or one), month by month: reversed that may be taken back, taken back, balance. */
  async ledger(companyId: string, gstin?: string) {
    if (gstin !== undefined && !isValidGstin(gstin.trim().toUpperCase())) throw new BadRequestException('Not a valid GSTIN');
    const filings = await this.prisma.gstr3bFiling.findMany({
      where: { companyId, ...(gstin ? { gstin: gstin.trim().toUpperCase() } : {}) },
      include: { lines: true },
      orderBy: [{ gstin: 'asc' }, { period: 'asc' }],
    });
    const byGstin = new Map<string, typeof filings>();
    for (const f of filings) byGstin.set(f.gstin, [...(byGstin.get(f.gstin) ?? []), f]);
    return [...byGstin.entries()].map(([g, list]) => {
      const lines: FiledLine[] = list.flatMap((f) =>
        f.lines.map((l) => ({ kind: l.kind as FiledLine['kind'], filedMonth: month(f.period), sourceMonth: month(l.sourcePeriod), documentKey: l.documentKey, label: l.label, reason: l.reason, tax: { igst: l.igst, cgst: l.cgst, sgst: l.sgst, cess: l.cess } })),
      );
      const ledger = reclaimLedger(lines, list.map((f) => month(f.period)));
      const latest = list[list.length - 1];
      return {
        gstin: g,
        months: list.map((f, i) => ({
          id: f.id,
          month: month(f.period),
          filedOn: iso(f.filedOn),
          arn: f.arn,
          itcSource: f.itcSource,
          markedAt: f.createdAt.toISOString(),
          reversed: { ...fixed(ledger[i].reversed), documents: f.lines.filter((l) => l.kind === 'REVERSED').length },
          reclaimed: { ...fixed(ledger[i].reclaimed), documents: f.lines.filter((l) => l.kind === 'RECLAIMED').length },
          balance: fixed(ledger[i].balance),
          canUndo: f.id === latest.id,
        })),
        balance: fixed(ledger[ledger.length - 1].balance),
      };
    });
  }

  private async today(companyId: string): Promise<Date> {
    const regional = await this.prisma.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
    return businessDate(new Date(), isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE);
  }
}
