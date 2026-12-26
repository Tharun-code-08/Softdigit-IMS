import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { AuditAction, type Prisma } from '@prisma/client';
import { isOwnRecord } from '../../common/auth/hr-office.service';
import { checkAgain, FROM_A_FILE, hasErrors, keyUsed, sheetOf, type Sheet, type Upload } from '../../common/spreadsheets/list-file';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { SaveImportDto } from '../employee-import/employee-import.dto';
import { recordHrChanges } from '../employees/hr-history';
import { noEmployee } from '../hr-job/job-refusals';
import { loadLawValues } from '../hr-settings/law-values';
import { changedMeanwhile } from '../hr-setup/changed-meanwhile';
import { about, BEHIND_AN_IMPORT, PATIENT } from '../hr-setup/hr-setup-changes';
import { closedSince } from '../hr-setup/month-lock';
import { refused } from '../hr-setup/refusals';
import { formatDay } from '../payroll/pay-lines';
import { isOpening, openingOf, sumOf } from './balance';
import type { PersonLeaveDto } from './leave-balances.dto';
import { LeaveBalancesService } from './leave-balances.service';
import { writeDueCredits } from './due-credits';
import { payWhatFits } from './leave-recount';
import type { CheckedOpeningDto, SavedOpeningDto, SetOpeningDto } from './leave-opening.dto';
import { notHereThen, openingIsKept, openingTooLow, ownRecord, typeNotForThem } from './leave-refusals';
import { leaveFactsOf, loadLeavePeople, lockLeave, readLeaveFacts, type LeaveFacts, type LeaveStaff } from './leave.loader';
import { checkOpening, hasAnyOpening, hasOpening, isDaysOfOpening, isHereAtStart, isMoved, openingTypes, WRONG_DAYS, wrongOpening } from './opening-check';
import { openingTemplate } from './opening-template';

type Tx = Prisma.TransactionClient;
/** The new numbers of one person, by the id of the type. */
type Numbers = { person: LeaveStaff; days: ReadonlyMap<string, number> };

/** What everybody has left when leave starts here: typed in for one person, or for many from an Excel file, which is never kept. */
@Injectable()
export class LeaveOpeningService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly balances: LeaveBalancesService,
  ) {}

  /** `day`: the first day of leave, for the name of the file. */
  async template(user: RequestUser): Promise<{ day: string; file: Buffer }> {
    const companyId = requireCompanyId(user);
    const { start, types } = await leaveFactsOf(this.prisma, companyId);
    const people = (await loadLeavePeople(this.prisma, companyId))
      .filter((person) => isHereAtStart(person, start) && !isOwnRecord(user, person))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    return { day: formatDay(start.from), file: openingTemplate({ start, types: openingTypes(types, start), people }) };
  }

  async check(user: RequestUser, file: Upload | undefined): Promise<CheckedOpeningDto> {
    const companyId = requireCompanyId(user);
    const facts = await leaveFactsOf(this.prisma, companyId);
    return (await this.checked(this.prisma, user, sheetOf(file), facts)).result;
  }

  async save(user: RequestUser, file: Upload | undefined, { checked, key }: SaveImportDto): Promise<SavedOpeningDto> {
    const companyId = requireCompanyId(user);
    const facts = await leaveFactsOf(this.prisma, companyId);
    const sent = sheetOf(file);
    const now = await this.checked(this.prisma, user, sent, facts);
    // After the check: when the same file is saved at this moment, one of the two sees it.
    const savedBefore = await findSaved(this.prisma, companyId, key, sent.checksum);
    if (savedBefore) return savedBefore;
    assertSame(now.result, checked);
    const { saved, isNew } = await this.prisma.$transaction(async (tx) => {
      await lockLeave(tx, companyId, now.people.map(({ employeeId }) => employeeId));
      const savedBefore = await findSaved(tx, companyId, key, sent.checksum);
      if (savedBefore) return { saved: savedBefore, isNew: false };
      const facts = await readLeaveFacts(tx, companyId);
      const { result, people, staff } = await this.checked(tx, user, sent, facts);
      // It names the people, so exactly these are locked.
      assertSame(result, checked);
      const byId = new Map(staff.map((person) => [person.id, person]));
      const changed = await writeOpening(tx, user, facts, people.map(({ employeeId, days }) => ({ person: byId.get(employeeId)!, days })), FROM_A_FILE);
      const saved = { people: people.length, changed };
      await tx.hrLeaveImport.create({ data: { ...saved, companyId, key, checksum: sent.checksum, savedById: user.id, savedAt: new Date() } });
      return { saved, isNew: true };
    }, PATIENT);
    if (isNew) await this.log(user, saved);
    return saved;
  }

  /** Typed in for one person. Every refusal about a number names its type, because the page has a field for each. */
  async set(user: RequestUser, employeeId: string, { days: sent }: SetOpeningDto): Promise<PersonLeaveDto> {
    const companyId = requireCompanyId(user);
    const changed = await this.prisma.$transaction(async (tx) => {
      await lockLeave(tx, companyId, [employeeId]);
      const facts = await readLeaveFacts(tx, companyId);
      const { start } = facts;
      const [person] = await loadLeavePeople(tx, companyId, [employeeId]);
      if (!person) throw noEmployee();
      if (isOwnRecord(user, person)) throw ownRecord();
      const types = openingTypes(facts.types, start);
      if (!hasAnyOpening(person, types, start)) throw notHereThen(person.name, start.from);
      const days = new Map<string, number>();
      for (const { typeId, days: number, was } of sent) {
        const type = types.find(({ id }) => id === typeId);
        if (!type) throw typeNotForThem(typeId);
        if (openingOf(person.lines, typeId) !== was) throw await otherNumber(tx, person, typeId);
        if (!isDaysOfOpening(number)) throw refused('days', WRONG_DAYS, { typeId });
        const wrong = wrongOpening(person, type, start, number);
        if (wrong) throw wrong.code === 'TOO_LOW' ? openingTooLow(typeId, wrong.least) : typeNotForThem(typeId);
        if (hasOpening(person, type, start)) days.set(typeId, number);
      }
      return writeOpening(tx, user, facts, [{ person, days }]);
    }, BEHIND_AN_IMPORT);
    if (changed) await this.log(user, { people: 1, changed }, employeeId);
    return this.balances.ofPerson(user, employeeId);
  }

  /** Every problem of every row, the numbers as they would be saved, and everybody in the company. */
  private async checked(db: Tx | PrismaService, user: RequestUser, { sheet, checksum }: { sheet: Sheet; checksum: string }, { start, types }: LeaveFacts) {
    const companyId = requireCompanyId(user);
    const [law, staff] = await Promise.all([loadLawValues(db), loadLeavePeople(db, companyId)]);
    const closed = await closedSince(db, companyId, staff.map(({ id }) => id), start.from);
    const own = staff.filter((person) => isOwnRecord(user, person)).map(({ id }) => id);
    return { ...checkOpening(sheet, checksum, { start, law, types, people: staff, own, closed }), staff };
  }

  /** Counts, never days: those are in the HR history only. */
  private log(user: RequestUser, counts: SavedOpeningDto, entityId?: string) {
    return this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'HR_LEAVE_OPENING', entityId, newValues: { event: 'LEAVE_OPENING_SET', ...counts } });
  }
}

function assertSame(result: CheckedOpeningDto, checked: string) {
  if (result.checked !== checked) throw checkAgain(result);
  if (result.errors) throw hasErrors();
}

/** The answer of a file that was saved with this key. */
async function findSaved(db: Pick<Tx, 'hrLeaveImport'>, companyId: string, key: string, checksum: string): Promise<SavedOpeningDto | null> {
  const stored = await db.hrLeaveImport.findUnique({ where: { companyId_key: { companyId, key } } });
  if (!stored) return null;
  if (stored.checksum !== checksum) throw keyUsed();
  return { people: stored.people, changed: stored.changed };
}

/** The number of a type is not the one that the page showed. */
async function otherNumber(tx: Tx, { lines }: LeaveStaff, typeId: string) {
  const last = lines.filter((line) => line.typeId === typeId && isOpening(line)).sort((a, b) => b.enteredAt.getTime() - a.enteredAt.getTime())[0];
  return last ? changedMeanwhile(tx, { changedById: last.enteredById, changedAt: last.enteredAt }, { typeId }) : refused('was', 'Load the page again.', { typeId });
}

/**
 * Writes what differs from the numbers that are here. The first number of a type is its opening line, also when it is 0; later
 * ones are written as the difference. Answers for how many people something changed. Refuses what would change the balance of a
 * closed month.
 */
async function writeOpening(tx: Tx, user: RequestUser, facts: LeaveFacts, rows: Numbers[], reason?: string): Promise<number> {
  const companyId = requireCompanyId(user);
  const now = new Date();
  const changed = rows.flatMap(({ person, days }) => {
    const numbers = [...days].map(([typeId, to]) => ({ typeId, from: openingOf(person.lines, typeId), to })).filter(({ from, to }) => from !== to);
    return numbers.length ? [{ person, numbers }] : [];
  });
  // Every closed month from the first day of leave on keeps what people had left then. A first number of 0 changes no balance.
  // The rows of a file were asked about this already.
  const moved = changed.filter(({ numbers }) => numbers.some(({ from, to }) => isMoved(from, to))).map(({ person }) => person);
  const closed = await closedSince(tx, companyId, moved.map(({ id }) => id), facts.start.from);
  for (const { id, name } of moved) if (closed.has(id)) throw openingIsKept(closed.get(id)!, name);
  // A lower number can rest on days that are due and not written yet. From now on nothing takes them back.
  for (const type of facts.types) {
    const lowered = changed.filter(({ numbers }) => numbers.some(({ typeId, from, to }) => typeId === type.id && from !== null && to < from));
    await writeDueCredits(tx, companyId, { ...facts, types: [type], people: lowered.map(({ person }) => person) }, now);
  }
  const line = { companyId, day: facts.start.from, enteredById: user.id, enteredAt: now };
  await tx.hrLeaveLine.createMany({
    data: changed.flatMap(({ person, numbers }) => numbers.map(({ typeId, from, to }) => ({
      ...line, employeeId: person.id, typeId,
      ...(from === null
        ? { kind: 'OPENING' as const, key: 'OPENING', days: to }
        : { kind: 'ADJUSTED' as const, key: `OPENING:${randomUUID()}`, days: sumOf([to, -from]), reason: 'Opening balance corrected' }),
    }))),
  });
  const nameOf = new Map(facts.types.map(({ id, name }) => [id, name]));
  await recordHrChanges(tx, user, {
    action: 'LEAVE_OPENING_SET', reason,
    people: changed.map(({ person, numbers }) => ({
      employeeId: person.id,
      changes: numbers.flatMap(({ typeId, from, to }) => [about('leaveType', nameOf.get(typeId)!), { field: 'leaveDays', from: from === null ? null : String(from), to: String(to) }]),
    })),
  });
  const risen = changed.filter(({ numbers }) => numbers.some(({ from, to }) => to > (from ?? 0))).map(({ person }) => person.id);
  if (risen.length) await payWhatFits(tx, { companyId, employeeIds: risen, by: user.id });
  return changed.length;
}
