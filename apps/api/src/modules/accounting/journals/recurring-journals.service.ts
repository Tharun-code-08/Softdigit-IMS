import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { AccountingBooksStatus, AuditAction, JournalEntryStatus, JournalEntryType, Prisma, RecurringJournalStatus, RecurringRunStatus } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { businessDate, DEFAULT_TIME_ZONE, isValidTimeZone } from '../../../common/utils/business-date';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { assertBooksSetUp, assertCanApprove } from '../core/books-guards';
import { type NormalisedLine, toLedgerHttpError } from '../ledger/ledger-posting.service';
import type { SaveRecurringJournalDto } from './dto/recurring-journal.dto';
import { JournalEntryService } from './journal-entry.service';
import { datesDue, nextOccurrence, occurrenceOnOrAfter, type Schedule, upcoming } from './recurring-dates';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const dateOnly = (value: string) => new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
const ZERO = new Prisma.Decimal(0);

const withLines = { lines: { orderBy: { lineNo: 'asc' } } } satisfies Prisma.RecurringJournalInclude;
type ScheduleWithLines = Prisma.RecurringJournalGetPayload<{ include: typeof withLines }>;

/** What one date came to. ALREADY: another run made it first. */
type DateResult = { status: RecurringRunStatus | 'ALREADY'; entryNumber?: string; reason?: string };
export type RunSummary = { made: number; posted: number; pendingApproval: number; drafts: number; failed: { name: string; date: string; reason: string }[] };

const scheduleOf = (row: { frequency: Schedule['frequency']; startDate: Date; endDate: Date | null; repeatOnLastDay: boolean }): Schedule => ({
  frequency: row.frequency,
  startDate: row.startDate,
  endDate: row.endDate,
  repeatOnLastDay: row.repeatOnLastDay,
});

/** A refusal as a person can read it (a locked period, a frozen account, over a budget set to stop…). */
function reasonOf(error: unknown): string {
  const readable = toLedgerHttpError(error);
  if (readable instanceof HttpException) {
    const body = readable.getResponse();
    const message = typeof body === 'string' ? body : (body as { message?: string | string[] }).message;
    return (Array.isArray(message) ? message.join(', ') : message) ?? readable.message;
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * Recurring journals (accounting roadmap 6.6): a journal made again on a schedule. When each date comes, the nightly
 * job (or "Run what is due") makes the journal as whoever last saved the schedule and posts it, sends it to the named
 * approver when it reaches the approval threshold, or leaves it as a draft. A date that cannot be made (a locked
 * period, a frozen account, over a budget set to stop) is recorded as failed with the reason, can be tried again, and
 * does not hold up the dates after it.
 */
@Injectable()
export class RecurringJournalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly journals: JournalEntryService,
  ) {}

  async list(companyId: string) {
    const rows = await this.prisma.recurringJournal.findMany({
      where: { companyId },
      include: { ...withLines, runs: { orderBy: { occurrenceDate: 'desc' }, take: 1 } },
      orderBy: [{ status: 'asc' }, { name: 'asc' }],
    });
    return rows.map((row) => ({ ...this.view(row), lastRun: row.runs[0] ? runView(row.runs[0]) : null }));
  }

  /** One recurring journal, its next dates and what its runs made. */
  async get(companyId: string, id: string) {
    const row = await this.prisma.recurringJournal.findFirst({
      where: { id, companyId },
      include: { ...withLines, runs: { orderBy: { occurrenceDate: 'desc' }, take: 36, include: { journalEntry: { select: { entryNumber: true, status: true } } } } },
    });
    if (!row) throw new NotFoundException('Recurring journal not found');
    return {
      ...this.view(row),
      runs: row.runs.map((run) => ({ ...runView(run), journal: run.journalEntry ? { entryNumber: run.journalEntry.entryNumber, status: run.journalEntry.status } : null })),
    };
  }

  async create(user: RequestUser, companyId: string, dto: SaveRecurringJournalDto) {
    return this.prisma.$transaction(
      async (tx) => {
        const checked = await this.check(tx, user, companyId, dto);
        const next = nextOccurrence(checked.schedule, null);
        const created = await this.uniqueName(dto.name, () =>
          tx.recurringJournal.create({
            data: {
              companyId,
              ...this.fields(dto, checked),
              status: next ? RecurringJournalStatus.ACTIVE : RecurringJournalStatus.ENDED,
              nextRunDate: next,
              createdById: user.id,
              lines: { create: lineRows(companyId, checked.lines) },
            },
            include: withLines,
          }),
        );
        await this.audit.logTenant(
          user,
          { action: AuditAction.CREATE, entityType: 'RECURRING_JOURNAL', entityId: created.id, newValues: { name: created.name, frequency: created.frequency, startDate: iso(created.startDate) } },
          tx,
        );
        return this.view(created);
      },
      { timeout: 20_000, maxWait: 10_000 },
    );
  }

  /** Changes a recurring journal; its next date is worked out again from the last date it made. */
  async update(user: RequestUser, companyId: string, id: string, dto: SaveRecurringJournalDto) {
    return this.prisma.$transaction(
      async (tx) => {
        const current = await tx.recurringJournal.findFirst({ where: { id, companyId } });
        if (!current) throw new NotFoundException('Recurring journal not found');
        const checked = await this.check(tx, user, companyId, dto);
        const next = nextOccurrence(checked.schedule, current.lastRunDate);
        const status = current.status === RecurringJournalStatus.PAUSED ? RecurringJournalStatus.PAUSED : next ? RecurringJournalStatus.ACTIVE : RecurringJournalStatus.ENDED;
        await tx.recurringJournalLine.deleteMany({ where: { recurringJournalId: id } });
        const updated = await this.uniqueName(dto.name, () =>
          tx.recurringJournal.update({
            where: { id },
            data: { ...this.fields(dto, checked), status, nextRunDate: next, updatedById: user.id, lines: { create: lineRows(companyId, checked.lines) } },
            include: withLines,
          }),
        );
        await this.audit.logTenant(
          user,
          { action: AuditAction.UPDATE, entityType: 'RECURRING_JOURNAL', entityId: id, newValues: { name: updated.name, status, nextRunDate: next ? iso(next) : null } },
          tx,
        );
        return this.view(updated);
      },
      { timeout: 20_000, maxWait: 10_000 },
    );
  }

  /** Skipped by the nightly job until resumed. */
  pause(user: RequestUser, companyId: string, id: string) {
    return this.move(user, companyId, id, [RecurringJournalStatus.ACTIVE], () => ({ status: RecurringJournalStatus.PAUSED }), 'paused');
  }

  /** Carries on from the next date to come: the dates while it was paused are not made up. */
  async resume(user: RequestUser, companyId: string, id: string) {
    const today = await this.today(companyId);
    return this.move(
      user,
      companyId,
      id,
      [RecurringJournalStatus.PAUSED],
      (row) => {
        const from = row.lastRunDate && row.lastRunDate.getTime() >= today.getTime() ? new Date(row.lastRunDate.getTime() + 86_400_000) : today;
        const next = occurrenceOnOrAfter(scheduleOf(row), from);
        return { status: next ? RecurringJournalStatus.ACTIVE : RecurringJournalStatus.ENDED, nextRunDate: next };
      },
      'resumed',
    );
  }

  /** Stops it for good (the journals it made stay as they are). */
  end(user: RequestUser, companyId: string, id: string) {
    return this.move(user, companyId, id, [RecurringJournalStatus.ACTIVE, RecurringJournalStatus.PAUSED], () => ({ status: RecurringJournalStatus.ENDED, nextRunDate: null }), 'ended');
  }

  /** Deletes one that never made a journal; one that did is ended instead, so its history stays. */
  async remove(user: RequestUser, companyId: string, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.recurringJournal.findFirst({ where: { id, companyId }, include: { _count: { select: { runs: true } } } });
      if (!current) throw new NotFoundException('Recurring journal not found');
      if (current._count.runs) throw new ConflictException('It has made journals already: end it instead, so its history stays');
      await tx.recurringJournal.delete({ where: { id } });
      await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'RECURRING_JOURNAL', entityId: id, oldValues: { name: current.name } }, tx);
      return { deleted: true };
    });
  }

  /**
   * Makes every date due up to `upTo` (by default today in the company's time zone), for each active recurring
   * journal, oldest first. The nightly job calls it with no person: each journal is made as whoever last saved its
   * schedule.
   */
  async runDue(companyId: string, upTo: Date, person: RequestUser | null): Promise<RunSummary> {
    const schedules = await this.prisma.recurringJournal.findMany({
      where: { companyId, status: RecurringJournalStatus.ACTIVE, nextRunDate: { lte: upTo } },
      include: withLines,
      orderBy: { name: 'asc' },
    });
    const summary: RunSummary = { made: 0, posted: 0, pendingApproval: 0, drafts: 0, failed: [] };
    for (const schedule of schedules) {
      for (const date of datesDue(scheduleOf(schedule), schedule.nextRunDate!, upTo)) {
        const result = await this.makeDate(schedule, date, person);
        tally(summary, schedule.name, date, result);
        await this.advance(schedule, date);
      }
    }
    return summary;
  }

  /** Tries a failed date again (after the period was opened, the account unfrozen or the budget raised). */
  async retry(user: RequestUser, companyId: string, runId: string): Promise<RunSummary> {
    const run = await this.prisma.recurringJournalRun.findFirst({ where: { id: runId, companyId }, include: { recurringJournal: { include: withLines } } });
    if (!run) throw new NotFoundException('Run not found');
    if (run.status !== RecurringRunStatus.FAILED) throw new ConflictException('Only a date that failed can be tried again');
    const freed = await this.prisma.recurringJournalRun.deleteMany({ where: { id: runId, status: RecurringRunStatus.FAILED } });
    if (freed.count !== 1) throw new ConflictException('The run changed meanwhile; refresh and retry');
    const summary: RunSummary = { made: 0, posted: 0, pendingApproval: 0, drafts: 0, failed: [] };
    tally(summary, run.recurringJournal.name, run.occurrenceDate, await this.makeDate(run.recurringJournal, run.occurrenceDate, user));
    return summary;
  }

  async today(companyId: string): Promise<Date> {
    const regional = await this.prisma.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
    return businessDate(new Date(), isValidTimeZone(regional?.timeZone) ? regional!.timeZone : DEFAULT_TIME_ZONE);
  }

  // ---------------------------------------------------------------------------------------------------------------

  /** Makes the journal for one date, in its own transaction, and records the run (or why it failed). */
  private async makeDate(schedule: ScheduleWithLines, date: Date, person: RequestUser | null): Promise<DateResult> {
    const actor = person ?? actorFor(schedule);
    const key = { recurringJournalId: schedule.id, occurrenceDate: date };
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          if (await tx.recurringJournalRun.findUnique({ where: { recurringJournalId_occurrenceDate: key }, select: { id: true } })) return { status: 'ALREADY' as const };
          const settings = await assertBooksSetUp(tx, schedule.companyId);
          const entry = await this.journals.createDraftInTx(
            tx,
            actor,
            schedule.companyId,
            {
              entryType: schedule.entryType,
              postingDate: iso(date),
              reference: schedule.reference ?? undefined,
              remarks: schedule.remarks ?? schedule.name,
              lines: schedule.lines.map((l) => ({
                accountId: l.accountId,
                debit: Number(l.debit),
                credit: Number(l.credit),
                shopId: l.shopId ?? undefined,
                costCenterId: l.costCenterId ?? undefined,
                partyType: l.partyType ?? undefined,
                partyId: l.partyId ?? undefined,
                remarks: l.remarks ?? undefined,
                dimensions: (l.dimensions ?? {}) as Record<string, string>,
              })),
            },
            `RECURRING:${schedule.id}`,
          );
          let status: RecurringRunStatus = RecurringRunStatus.DRAFT;
          let note: string | null = schedule.postAutomatically ? null : 'Made as a draft, to be posted by hand';
          if (schedule.postAutomatically) {
            const threshold = settings.journalApprovalThreshold;
            if (threshold && entry.totalDebit.gte(threshold) && !schedule.approverId) {
              note = `${threshold.toFixed(2)} or more needs an approver and none is named: left as a draft`;
            } else {
              // Over a budget set to stop, or in a locked period, this throws and the whole date rolls back.
              const submitted = await this.journals.submitInTx(tx, actor, schedule.companyId, entry.id, { approverId: schedule.approverId ?? undefined });
              status = submitted.status === JournalEntryStatus.POSTED ? RecurringRunStatus.POSTED : RecurringRunStatus.PENDING_APPROVAL;
            }
          }
          await tx.recurringJournalRun.create({ data: { ...key, companyId: schedule.companyId, status, journalEntryId: entry.id, note } });
          return { status, entryNumber: entry.entryNumber };
        },
        { timeout: 20_000, maxWait: 10_000 },
      );
    } catch (error) {
      // Another run made this date meanwhile (the date's run is unique), or it was refused: record why.
      if (await this.prisma.recurringJournalRun.findUnique({ where: { recurringJournalId_occurrenceDate: key }, select: { id: true } })) return { status: 'ALREADY' };
      const reason = reasonOf(error).slice(0, 500);
      await this.prisma.recurringJournalRun.createMany({ data: [{ ...key, companyId: schedule.companyId, status: RecurringRunStatus.FAILED, note: reason }], skipDuplicates: true });
      return { status: RecurringRunStatus.FAILED, reason };
    }
  }

  /** Moves the schedule past a date it has dealt with (made or failed). */
  private async advance(schedule: ScheduleWithLines, date: Date) {
    const next = nextOccurrence(scheduleOf(schedule), date);
    await this.prisma.recurringJournal.updateMany({
      where: { id: schedule.id, status: RecurringJournalStatus.ACTIVE },
      data: { lastRunDate: date, nextRunDate: next, ...(next ? {} : { status: RecurringJournalStatus.ENDED }) },
    });
  }

  private async move(
    user: RequestUser,
    companyId: string,
    id: string,
    from: RecurringJournalStatus[],
    change: (row: ScheduleWithLines) => { status: RecurringJournalStatus; nextRunDate?: Date | null },
    verb: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.recurringJournal.findFirst({ where: { id, companyId }, include: withLines });
      if (!current) throw new NotFoundException('Recurring journal not found');
      if (!from.includes(current.status)) throw new ConflictException(`A recurring journal that is ${current.status.toLowerCase()} cannot be ${verb}`);
      const data = change(current);
      const moved = await tx.recurringJournal.updateMany({ where: { id, status: current.status }, data: { ...data, updatedById: user.id } });
      if (moved.count !== 1) throw new ConflictException('The recurring journal changed meanwhile; refresh and retry');
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'RECURRING_JOURNAL', entityId: id, newValues: { status: data.status } }, tx);
      return this.view(await tx.recurringJournal.findUniqueOrThrow({ where: { id }, include: withLines }));
    });
  }

  /** Lines checked as a journal's would be; dates in order and not before the books start; a real approver. */
  private async check(tx: Prisma.TransactionClient, user: RequestUser, companyId: string, dto: SaveRecurringJournalDto) {
    const settings = await assertBooksSetUp(tx, companyId);
    if (dto.entryType === JournalEntryType.OPENING) throw new BadRequestException('Opening entries are made once, not on a schedule');
    const startDate = dateOnly(dto.startDate);
    const endDate = dto.endDate ? dateOnly(dto.endDate) : null;
    if (endDate && endDate < startDate) throw new BadRequestException('The end date is before the first date');
    if (settings.status === AccountingBooksStatus.ACTIVE && settings.booksStartDate && startDate < settings.booksStartDate) {
      throw new BadRequestException(`The books start on ${iso(settings.booksStartDate)}; the first date cannot be earlier`);
    }
    const lines = await this.journals.validateLinesInTx(tx, companyId, dto.lines, dto.entryType);
    // Journals are made as whoever saves the schedule, who cannot approve them as well.
    if (dto.approverId) await assertCanApprove(tx, companyId, dto.approverId, user.id);
    return { lines, startDate, endDate, schedule: { frequency: dto.frequency, startDate, endDate, repeatOnLastDay: dto.repeatOnLastDay ?? false } satisfies Schedule };
  }

  private fields(dto: SaveRecurringJournalDto, checked: { startDate: Date; endDate: Date | null }) {
    return {
      name: dto.name.trim(),
      entryType: dto.entryType ?? JournalEntryType.JOURNAL,
      reference: dto.reference?.trim() || null,
      remarks: dto.remarks?.trim() || null,
      frequency: dto.frequency,
      startDate: checked.startDate,
      endDate: checked.endDate,
      repeatOnLastDay: dto.repeatOnLastDay ?? false,
      postAutomatically: dto.postAutomatically ?? true,
      approverId: dto.approverId ?? null,
    };
  }

  private async uniqueName<T>(name: string, write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException(`There is already a recurring journal called ${name.trim()}`);
      throw error;
    }
  }

  private view(row: ScheduleWithLines) {
    const amount = row.lines.reduce((sum, l) => sum.add(l.debit), ZERO);
    return {
      id: row.id,
      name: row.name,
      entryType: row.entryType,
      reference: row.reference,
      remarks: row.remarks,
      frequency: row.frequency,
      startDate: iso(row.startDate),
      endDate: row.endDate ? iso(row.endDate) : null,
      repeatOnLastDay: row.repeatOnLastDay,
      postAutomatically: row.postAutomatically,
      approverId: row.approverId,
      status: row.status,
      nextRunDate: row.nextRunDate ? iso(row.nextRunDate) : null,
      lastRunDate: row.lastRunDate ? iso(row.lastRunDate) : null,
      amount: amount.toFixed(2),
      upcoming: row.status === RecurringJournalStatus.ACTIVE ? upcoming(scheduleOf(row), row.nextRunDate, 3).map(iso) : [],
      lines: row.lines.map((l) => ({
        lineNo: l.lineNo,
        accountId: l.accountId,
        shopId: l.shopId,
        costCenterId: l.costCenterId,
        partyType: l.partyType,
        partyId: l.partyId,
        debit: l.debit.toFixed(2),
        credit: l.credit.toFixed(2),
        remarks: l.remarks,
        dimensions: l.dimensions,
      })),
    };
  }
}

function lineRows(companyId: string, lines: NormalisedLine[]) {
  return lines.map((l, i) => ({
    companyId,
    lineNo: i + 1,
    accountId: l.accountId,
    shopId: l.shopId,
    costCenterId: l.costCenterId,
    partyType: l.partyType,
    partyId: l.partyId,
    debit: l.debit,
    credit: l.credit,
    remarks: l.remarks,
    dimensions: l.dimensions,
  }));
}

/** Who the nightly job makes a schedule's journals as: whoever last saved it. */
function actorFor(schedule: { companyId: string; createdById: string | null; updatedById: string | null }): RequestUser {
  return { id: schedule.updatedById ?? schedule.createdById ?? '', companyId: schedule.companyId, email: '', role: 'OWNER', shopId: null, tenantShopIds: [], permissions: [] } as RequestUser;
}

function runView(run: { id: string; occurrenceDate: Date; status: RecurringRunStatus; journalEntryId: string | null; note: string | null; createdAt: Date }) {
  return { id: run.id, date: iso(run.occurrenceDate), status: run.status, journalEntryId: run.journalEntryId, note: run.note, at: run.createdAt };
}

function tally(summary: RunSummary, name: string, date: Date, result: DateResult) {
  if (result.status === 'ALREADY') return;
  if (result.status === RecurringRunStatus.FAILED) {
    summary.failed.push({ name, date: iso(date), reason: result.reason ?? 'Failed' });
    return;
  }
  summary.made += 1;
  if (result.status === RecurringRunStatus.POSTED) summary.posted += 1;
  else if (result.status === RecurringRunStatus.PENDING_APPROVAL) summary.pendingApproval += 1;
  else summary.drafts += 1;
}
