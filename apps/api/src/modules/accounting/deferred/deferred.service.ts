import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DeferredKind, DeferredLineStatus, DeferredScheduleStatus, PaymentAllocationDocType, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { tagged } from '../dimensions/dimension-rules';
import { type AccountKey, DocumentVoucherService, type VoucherLine } from '../posting/document-voucher.service';
import { deferralSlices } from './deferred-schedule';

const SOURCE = 'DEFERRED_SCHEDULE';
const ZERO = new Prisma.Decimal(0);
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** One deferred line of a document, in the base currency. */
export type DeferredLineInput = {
  itemId: string;
  description: string;
  amount: Prisma.Decimal;
  start: Date;
  end: Date;
  recognizeAccountId?: string;
  /** Accounting dimensions (10.1b) its recognitions carry: the document's, and a bill line's over them. */
  dimensions?: Record<string, string>;
};

export type ProcessResult = { posted: number; amount: string; failed: { documentNumber: string; periodEnd: string; reason: string }[] };

/**
 * Deferred revenue and expense (accounting roadmap 6.4). A document line for a service over a period is booked to
 * Deferred Revenue (or Deferred Expense) when the document posts; its schedule then recognizes it into income (or the
 * expense) month by month over the service period, by days, each month on its last day: from the nightly job, or when
 * someone processes what is due. Voiding the document reverses what was recognized and cancels the rest.
 */
@Injectable()
export class DeferredService {
  private readonly logger = new Logger(DeferredService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly vouchers: DocumentVoucherService,
  ) {}

  /**
   * The schedules of a document's deferred lines, made in the document's own transaction: each split into its months.
   * `recognizeKey` names the account recognized into (unless a line names its own), `deferredKey` the account it waits in.
   */
  async createForDocument(
    tx: Prisma.TransactionClient,
    input: {
      companyId: string;
      kind: DeferredKind;
      documentType: PaymentAllocationDocType;
      documentId: string;
      documentNumber: string;
      shopId: string;
      recognizeKey?: AccountKey;
      deferredKey: AccountKey;
      lines: DeferredLineInput[];
      createdById?: string | null;
    },
  ) {
    if (!input.lines.length) return [];
    const keys = [input.deferredKey, ...(input.recognizeKey ? [input.recognizeKey] : [])];
    const accounts = await tx.glAccount.findMany({ where: { companyId: input.companyId, templateKey: { in: keys } }, select: { id: true, templateKey: true } });
    const accountOf = (key: AccountKey) => {
      const found = accounts.find((a) => a.templateKey === key);
      if (!found) throw new BadRequestException(`The books have no ${key.replace(/_/g, ' ')} account for deferred ${input.kind === DeferredKind.REVENUE ? 'revenue' : 'expense'}`);
      return found.id;
    };
    const deferredAccountId = accountOf(input.deferredKey);
    const created = [];
    for (const line of input.lines) {
      const recognizeAccountId = line.recognizeAccountId ?? accountOf(input.recognizeKey!);
      const slices = deferralSlices(line.amount, line.start, line.end);
      created.push(
        await tx.deferredSchedule.create({
          data: {
            companyId: input.companyId,
            kind: input.kind,
            documentType: input.documentType,
            documentId: input.documentId,
            documentNumber: input.documentNumber,
            itemId: line.itemId,
            shopId: input.shopId,
            description: line.description,
            dimensions: line.dimensions ?? {},
            recognizeAccountId,
            deferredAccountId,
            amount: line.amount,
            startDate: line.start,
            endDate: line.end,
            createdById: input.createdById ?? null,
            lines: { create: slices.map((s) => ({ companyId: input.companyId, periodStart: s.periodStart, periodEnd: s.periodEnd, amount: s.amount })) },
          },
          select: { id: true },
        }),
      );
    }
    return created;
  }

  /**
   * Recognizes what is due by a date: each pending month whose last day has come, oldest first, each in its own
   * transaction. A month that cannot post (its period locked, an account frozen) stays pending with the reason.
   */
  async processDue(companyId: string, upTo: Date, userId: string | null): Promise<ProcessResult> {
    const due = await this.prisma.deferredScheduleLine.findMany({
      where: { companyId, status: DeferredLineStatus.PENDING, periodEnd: { lte: upTo }, schedule: { status: DeferredScheduleStatus.ACTIVE } },
      orderBy: [{ periodEnd: 'asc' }, { periodStart: 'asc' }],
      include: { schedule: true },
      take: 5000,
    });
    let posted = 0;
    let amount = ZERO;
    const failed: ProcessResult['failed'] = [];
    for (const line of due) {
      try {
        const done = await this.prisma.$transaction(async (tx) => {
          // Claimed here, so a second run at the same moment skips it.
          const claimed = await tx.deferredScheduleLine.updateMany({ where: { id: line.id, status: DeferredLineStatus.PENDING }, data: { status: DeferredLineStatus.POSTED, postedAt: new Date(), note: null } });
          if (!claimed.count) return false;
          const s = line.schedule;
          const result = await this.vouchers.post(tx, {
            shopId: s.shopId,
            sourceType: SOURCE,
            sourceId: line.id,
            sourceEvent: 'POST',
            postingDate: line.periodEnd,
            reference: s.documentNumber,
            description: `${s.kind === DeferredKind.REVENUE ? 'Revenue' : 'Expense'} recognized for ${s.documentNumber}, ${iso(line.periodStart)} to ${iso(line.periodEnd)}: ${s.description}`.slice(0, 500),
            createdById: userId,
            lines: recognitionLines(s, line.amount),
          });
          if (!result) throw new BadRequestException('The books are not active');
          await tx.deferredScheduleLine.update({ where: { id: line.id }, data: { voucherId: result.voucherId } });
          await tx.deferredSchedule.update({ where: { id: s.id }, data: { recognizedAmount: { increment: line.amount } } });
          const left = await tx.deferredScheduleLine.count({ where: { scheduleId: s.id, status: DeferredLineStatus.PENDING } });
          if (!left) await tx.deferredSchedule.update({ where: { id: s.id }, data: { status: DeferredScheduleStatus.COMPLETED } });
          return true;
        });
        if (done) {
          posted += 1;
          amount = amount.add(line.amount);
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        failed.push({ documentNumber: line.schedule.documentNumber, periodEnd: iso(line.periodEnd), reason });
        await this.prisma.deferredScheduleLine.update({ where: { id: line.id }, data: { note: reason.slice(0, 500) } }).catch(() => undefined);
      }
    }
    if (failed.length) this.logger.warn(`Deferred recognition for company ${companyId}: ${failed.length} month(s) could not post`);
    return { posted, amount: amount.toFixed(2), failed };
  }

  /**
   * A voided document's schedules end: what was recognized is reversed (dated `on`, else today in the company's time
   * zone), what was pending is cancelled.
   */
  async cancelForDocument(tx: Prisma.TransactionClient, documentType: PaymentAllocationDocType, documentId: string, on: Date | undefined, userId: string | null) {
    const schedules = await tx.deferredSchedule.findMany({ where: { documentType, documentId, status: { not: DeferredScheduleStatus.CANCELLED } }, include: { lines: true } });
    for (const s of schedules) {
      for (const line of s.lines) {
        if (line.status === DeferredLineStatus.POSTED) {
          await this.vouchers.reverseOrMirror(tx, {
            shopId: s.shopId,
            sourceType: SOURCE,
            sourceId: line.id,
            originalEvent: 'POST',
            event: 'REVERSE',
            postingDate: on,
            reference: s.documentNumber,
            description: `Recognition reversed: ${s.documentNumber} voided`,
            createdById: userId,
            lines: recognitionLines(s, line.amount),
          });
          await tx.deferredScheduleLine.update({ where: { id: line.id }, data: { status: DeferredLineStatus.REVERSED } });
        } else if (line.status === DeferredLineStatus.PENDING) {
          await tx.deferredScheduleLine.update({ where: { id: line.id }, data: { status: DeferredLineStatus.CANCELLED } });
        }
      }
      await tx.deferredSchedule.update({ where: { id: s.id }, data: { status: DeferredScheduleStatus.CANCELLED, cancelledAt: new Date() } });
    }
    return schedules.length;
  }

  /** The schedules, newest first, with what is recognized, what is left and the next month due. */
  async list(companyId: string, query: { kind?: DeferredKind; status?: DeferredScheduleStatus } = {}) {
    const rows = await this.prisma.deferredSchedule.findMany({
      where: { companyId, ...(query.kind ? { kind: query.kind } : {}), ...(query.status ? { status: query.status } : {}) },
      orderBy: [{ createdAt: 'desc' }],
      take: 500,
      include: {
        recognizeAccount: { select: { code: true, name: true } },
        deferredAccount: { select: { code: true, name: true } },
        lines: { where: { status: DeferredLineStatus.PENDING }, orderBy: { periodEnd: 'asc' }, take: 1, select: { periodEnd: true, amount: true, note: true } },
      },
    });
    return rows.map(({ lines, ...s }) => ({ ...s, remainingAmount: s.amount.sub(s.recognizedAmount), next: lines[0] ?? null }));
  }

  async get(companyId: string, id: string) {
    const schedule = await this.prisma.deferredSchedule.findFirst({
      where: { id, companyId },
      include: { recognizeAccount: { select: { code: true, name: true } }, deferredAccount: { select: { code: true, name: true } }, lines: { orderBy: { periodStart: 'asc' } } },
    });
    if (!schedule) throw new NotFoundException('Deferred schedule not found');
    return schedule;
  }
}

/**
 * Credit notes and returns are refused on an invoice whose revenue is deferred over a service period (for now): they
 * would reverse Sales the deferral has not yet recognized. A plain function, so document services need no injection.
 */
export async function assertNoLiveDeferral(tx: Prisma.TransactionClient, invoice: { id: string; invoiceNumber: string }, what: string) {
  const live = await tx.deferredSchedule.count({ where: { documentType: PaymentAllocationDocType.INVOICE, documentId: invoice.id, status: { not: DeferredScheduleStatus.CANCELLED } } });
  if (live) throw new BadRequestException(`${what} cannot be applied to invoice ${invoice.invoiceNumber}: its revenue is deferred over a service period, which credit notes do not handle yet`);
}

/** A month recognized: revenue moves from Deferred Revenue to income; an expense from Deferred Expense to the expense. */
function recognitionLines(s: { kind: DeferredKind; shopId: string; recognizeAccountId: string; deferredAccountId: string; dimensions?: unknown }, amount: Prisma.Decimal): VoucherLine[] {
  // Both lines carry the document's dimensions (10.1b): the deferred balance it was put into, and the income or expense.
  const dims = tagged(s.dimensions);
  return s.kind === DeferredKind.REVENUE
    ? [
        { accountId: s.deferredAccountId, shopId: s.shopId, amount, ...dims },
        { accountId: s.recognizeAccountId, shopId: s.shopId, amount: amount.neg(), ...dims },
      ]
    : [
        { accountId: s.recognizeAccountId, shopId: s.shopId, amount, ...dims },
        { accountId: s.deferredAccountId, shopId: s.shopId, amount: amount.neg(), ...dims },
      ];
}
