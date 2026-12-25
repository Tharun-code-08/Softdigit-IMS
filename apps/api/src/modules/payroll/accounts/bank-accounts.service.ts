import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, HrAccountWay, type Prisma } from '@prisma/client';
import { assertPayShown } from '../../../common/auth/hidden-pay';
import { HrOffice } from '../../../common/auth/hr-office.service';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import { lockEmployee } from '../../../common/auth/staff-phones';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { companyToday } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { bringAccountsUpToDate, bringPersonUpToDate, enterAccount, loadLines, opener } from '../../employees/account-store';
import { accountChanges, accountOn, accountState, type AccountFacts } from '../../employees/bank-accounts';
import { maskNumber, noVaultKey, sealedNumber } from '../../employees/employee-secrets';
import { recordHrChange, type AccountAction, type HrChange } from '../../employees/hr-history';
import { lastChange } from '../../employees/last-change';
import { noEmployee } from '../../hr-job/job-refusals';
import type { By } from '../../hr-job/job-state';
import type { Who } from '../../hr-job/job-store';
import { BankYes } from '../../hr-notice/bank-yes.service';
import { assertUnchanged } from '../../hr-setup/changed-meanwhile';
import { assertOpenDay, refused } from '../../hr-setup/refusals';
import { newestFirst } from '../../hr-setup/shift-times';
import { formatDay, parseDay } from '../pay-lines';
import { SAY, type BankAccountsDto, type NewBankAccountDto } from './bank-accounts.dto';

type Lines = Awaited<ReturnType<typeof loadLines>>;
type Step = { tx: Prisma.TransactionClient; who: Who; lines: Lines; today: Date; by: By };
/** What the history keeps. Null: nothing is different, and then nothing is written. */
type Done = { action: AccountAction; changes: HrChange[] } | null;

/** Refuses what belongs to the other way, and an account that is only half there. */
function assertWhole({ way, holder, account, ifsc, upi }: NewBankAccountDto): void {
  const [own, others] = way === 'BANK' ? [{ holder, account, ifsc }, { upi }] : [{ upi }, { holder, account, ifsc }];
  const other = Object.entries(others).find(([, value]) => value !== undefined);
  if (other) throw refused(other[0], 'This field is not known here.');
  const [empty] = Object.entries(own).filter(([, value]) => value === null);
  if (empty && Object.values(own).some((value) => value !== null)) throw refused(empty[0], SAY[empty[0] as keyof typeof SAY]);
}

/** What was typed, as it is stored. */
function factsOf(who: Who, { holder = null, account, ifsc = null, upi = null }: NewBankAccountDto): AccountFacts {
  if (!account) return { holder, ifsc, upiId: upi, sealed: null };
  const { hint, kekId, wrappedKey, ciphertext } = sealedNumber(who, 'BANK_ACCOUNT', account);
  return { holder, ifsc, upiId: upi, sealed: { hint, kekId, wrappedKey, ciphertext } };
}

/** The bank account and the UPI ID of a person by date, for a company with the new payroll. */
@Injectable()
export class BankAccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
    private readonly bankYes: BankYes,
  ) {}

  async of(user: RequestUser, employeeId: string): Promise<BankAccountsDto> {
    const companyId = requireCompanyId(user);
    const person = await this.prisma.employee.findFirst({ where: { id: employeeId, companyId }, select: { id: true, userId: true, payHiddenAt: true, recordVersion: true } });
    if (!person) throw noEmployee();
    assertPayShown(user, person);
    const [rules, today, lines, isNeeded] = await Promise.all([
      this.hrOffice.rulesFor(user), companyToday(this.prisma, companyId), loadLines(this.prisma, { companyId, employeeId }), this.bankYes.isNeeded(companyId),
    ]);
    // Shown as in use already, while the next change or the hourly job still has to bring them into the record.
    const onTheWay = Object.values(HrAccountWay).filter((way) => accountOn(lines, way, today)?.applied === false).length;
    return {
      // The one that the record has with them, so a page that shows them can be saved.
      version: person.recordVersion + onTheWay,
      canChange: rules.mayChangePeople && !rules.isOwn(person) && holdsPermission(user.permissions ?? [], 'employee:write') && !user.apiKeyId && !user.supportSessionId,
      yes: !isNeeded ? 'NOT_NEEDED' : (await this.bankYes.isGiven(this.prisma, companyId, employeeId)) ? 'GIVEN' : 'MISSING',
      lines: await this.shown(lines, today),
    };
  }

  async add(user: RequestUser, employeeId: string, dto: NewBankAccountDto): Promise<BankAccountsDto> {
    assertWhole(dto);
    const { way, from } = dto;
    const needsYes = !!(dto.account || dto.upi) && (await this.bankYes.isNeeded(requireCompanyId(user)));
    return this.write(user, employeeId, dto.version, async ({ tx, who, lines, today, by }) => {
      assertOpenDay('from', from, today, today);
      const day = parseDay(from);
      const facts = factsOf(who, dto);
      const changes = accountChanges(accountOn(lines, way, day), facts, opener(who));
      if (!changes.length) return null;
      if (needsYes) await this.bankYes.assertGiven(tx, who.companyId, employeeId);
      await enterAccount(tx, who, { way, from: day, facts }, today, by);
      return { action: 'BANK_ACCOUNT_SET', changes: [...changes, { field: 'from', from: null, to: from }] };
    });
  }

  takeBack(user: RequestUser, employeeId: string, lineId: string, version: number): Promise<BankAccountsDto> {
    return this.write(user, employeeId, version, async ({ tx, who, lines, today }) => {
      const line = lines.find(({ id }) => id === lineId);
      if (!line) throw new NotFoundException({ code: 'ACCOUNT_NOT_FOUND', message: 'This account was not found. It may have been taken back already.' });
      const { way, validFrom, applied } = line;
      // One that is in the record can lie ahead again when the clocks of the company were set back.
      if (applied || !validFrom || validFrom <= today) throw new ConflictException({ code: 'ACCOUNT_HAS_STARTED', message: 'This account has started. Enter another one from today instead.' });
      await tx.hrBankAccount.delete({ where: { id: lineId } });
      const changes = accountChanges(line, accountOn(lines.filter((other) => other !== line), way, validFrom), opener(who));
      return { action: 'BANK_ACCOUNT_TAKEN_BACK', changes: [...changes, { field: 'from', from: formatDay(validFrom), to: null }] };
    });
  }

  private async write(user: RequestUser, employeeId: string, version: number, work: (step: Step) => Promise<Done>): Promise<BankAccountsDto> {
    const companyId = requireCompanyId(user);
    const who = { companyId, employeeId };
    const rules = await this.hrOffice.rulesFor(user);
    rules.assertMayChangePeople();
    // What has started, and what an older server wrote into the record. In a transaction of its own, so that it stays when
    // the change is refused: the page that is loaded again has to show it.
    await bringPersonUpToDate(this.prisma, who);
    const done = await this.prisma.$transaction(async (tx) => {
      const person = await lockEmployee(tx, companyId, employeeId);
      if (!person) throw noEmployee();
      assertPayShown(user, person);
      rules.assertNotOwn(person);
      const now = new Date();
      const today = await companyToday(tx, companyId, now);
      // Again under the lock: midnight can have come since, or another change.
      await bringAccountsUpToDate(tx, who, today, { id: null, now });
      const { recordVersion, bankAccountNumber } = await tx.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { recordVersion: true, bankAccountNumber: true } });
      if (version !== recordVersion) await assertUnchanged(tx, version, { version: recordVersion, ...(await lastChange(tx, who)) });
      // A number that is not encrypted yet has no line, so another account would take its place without a trace.
      if (bankAccountNumber) throw noVaultKey();
      const change = await work({ tx, who, lines: await loadLines(tx, who), today, by: { id: user.id, now } });
      if (!change) return null;
      await tx.employee.update({ where: { id: employeeId }, data: { recordVersion: { increment: 1 }, updatedById: user.id }, select: { id: true } });
      await recordHrChange(tx, user, { ...change, employeeId });
      return change;
    });
    if (done) {
      // Which fields, never the values: those are in the HR history only.
      const changedFields = done.changes.map(({ field }) => field);
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'EMPLOYEE', entityId: employeeId, newValues: { event: done.action, changedFields } });
    }
    return this.of(user, employeeId);
  }

  private async shown(lines: Lines, today: Date): Promise<BankAccountsDto['lines']> {
    const ids = lines.flatMap(({ enteredById }) => enteredById ?? []);
    const users = new Map((await this.prisma.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } })).map(({ id, name }) => [id, name]));
    const lastEnteredFirst = [...lines].sort((a, b) => b.enteredAt.getTime() - a.enteredAt.getTime());
    return newestFirst(lastEnteredFirst).map((line) => {
      const { id, way, validFrom, holder, sealed, ifsc, upiId, enteredById, enteredAt } = line;
      return {
        id, way, state: accountState(lines, line, today), from: validFrom && formatDay(validFrom), holder, account: sealed && maskNumber(sealed.hint), ifsc, upi: upiId,
        by: enteredById && (users.get(enteredById) ?? 'A former user'), at: enteredAt.toISOString(),
      };
    });
  }
}
