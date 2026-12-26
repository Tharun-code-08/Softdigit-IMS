import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, HrAccountWay } from '@prisma/client';
import { assertPayShown } from '../../../common/auth/hidden-pay';
import { HrOffice, hrRefusal } from '../../../common/auth/hr-office.service';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { companyToday } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { bringPersonUpToDate, enterAccount, loadLines, opener } from '../../employees/account-store';
import { accountChanges, accountOn, accountState, type AccountFacts } from '../../employees/bank-accounts';
import { maskNumber, sealedNumber } from '../../employees/employee-secrets';
import { noEmployee } from '../../hr-job/job-refusals';
import type { Who } from '../../hr-job/job-store';
import { BankYes } from '../../hr-notice/bank-yes.service';
import { assertOpenDay, refused } from '../../hr-setup/refusals';
import { newestFirst } from '../../hr-setup/shift-times';
import { recordHrChange } from '../../employees/hr-history';
import { askOwner, endWaiting, factsOf as askedFacts, onlyOwnerNow, waitsForOwner } from '../changes/pay-changes';
import { changesOf } from '../changes/pay-changes.view';
import { formatDay, parseDay } from '../pay-lines';
import { type AccountDone, type AccountLines, type AccountStep, changeAccounts } from './account-changes';
import { SAY, type BankAccountsDto, type NewBankAccountDto } from './bank-accounts.dto';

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
    const changesPeople = rules.mayChangePeople && holdsPermission(user.permissions ?? [], 'employee:write');
    // Shown as in use already, while the next change or the hourly job still has to bring them into the record.
    const onTheWay = Object.values(HrAccountWay).filter((way) => accountOn(lines, way, today)?.applied === false).length;
    return {
      // The one that the record has with them, so a page that shows them can be saved.
      version: person.recordVersion + onTheWay,
      canChange: changesPeople && !rules.isOwn(person) && !user.apiKeyId && !user.supportSessionId,
      yes: !isNeeded ? 'NOT_NEEDED' : (await this.bankYes.isGiven(this.prisma, companyId, employeeId)) ? 'GIVEN' : 'MISSING',
      lines: await this.shown(lines, today),
      waits: (await waitsForOwner(this.prisma, this.hrOffice, user)) === 'WAITS',
      // Who only reads accounts is told of none that was only asked for or refused. HR is, also on their own record.
      changes: changesPeople ? await changesOf(this.prisma, companyId, employeeId, ['BANK', 'UPI']) : [],
    };
  }

  async add(user: RequestUser, employeeId: string, dto: NewBankAccountDto): Promise<BankAccountsDto> {
    assertWhole(dto);
    const { way, from } = dto;
    const needsYes = !!(dto.account || dto.upi) && (await this.bankYes.isNeeded(requireCompanyId(user)));
    const waits = await waitsForOwner(this.prisma, this.hrOffice, user);
    let takenBack = false;
    const page = await this.write(user, employeeId, dto.version, async ({ tx, who, lines, today, by }) => {
      assertOpenDay('from', from, today, today);
      const day = parseDay(from);
      const facts = factsOf(who, dto);
      const changes = accountChanges(accountOn(lines, way, day), facts, opener(who));
      if (!changes.length) {
        // Who enters what counts already does not want what waits in its place.
        const [asked] = await endWaiting(tx, { employeeId, way }, user);
        if (asked) {
          await recordHrChange(tx, user, { action: 'BANK_CHANGE_TAKEN_BACK', employeeId, changes: accountChanges(askedFacts(asked), facts, opener(who)) });
          takenBack = true;
        }
        return null;
      }
      if (needsYes) await this.bankYes.assertGiven(tx, who.companyId, employeeId);
      if (waits === 'OWNER_ONLY') throw onlyOwnerNow();
      const said = [...changes, { field: 'from', from: null, to: from }];
      if (waits === 'WAITS') {
        await askOwner(tx, user, { kind: way, employeeId, facts, day, reason: null, changes: said });
        return null;
      }
      await enterAccount(tx, who, { way, from: day, facts }, today, by);
      await endWaiting(tx, { employeeId, way }, user);
      return { action: 'BANK_ACCOUNT_SET', changes: said };
    });
    return takenBack ? { ...page, takenBack } : page;
  }

  /** Does not wait: another account can be entered in its place, and that one does. */
  async takeBack(user: RequestUser, employeeId: string, lineId: string, version: number): Promise<BankAccountsDto> {
    if ((await waitsForOwner(this.prisma, this.hrOffice, user)) !== 'COUNTS') throw hrRefusal('OWNER_ONLY', 'Every change of an account waits for the Owner here, so only the Owner can take one back. You can enter another one.');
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

  private async write(user: RequestUser, employeeId: string, version: number, work: (step: AccountStep) => Promise<AccountDone>): Promise<BankAccountsDto> {
    const companyId = requireCompanyId(user);
    const who = { companyId, employeeId };
    const rules = await this.hrOffice.rulesFor(user);
    rules.assertMayChangePeople();
    // What has started, and what an older server wrote into the record. In a transaction of its own, so that it stays when
    // the change is refused: the page that is loaded again has to show it.
    await bringPersonUpToDate(this.prisma, who);
    const done = await this.prisma.$transaction((tx) => changeAccounts(tx, who, { user, rules, actor: user, version }, work));
    if (done) {
      // Which fields, never the values: those are in the HR history only.
      const changedFields = done.changes.map(({ field }) => field);
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'EMPLOYEE', entityId: employeeId, newValues: { event: done.action, changedFields } });
    }
    return this.of(user, employeeId);
  }

  private async shown(lines: AccountLines, today: Date): Promise<BankAccountsDto['lines']> {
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
