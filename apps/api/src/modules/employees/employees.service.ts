import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, EmployeeStatus, Prisma, type EmployeeSecret } from '@prisma/client';
import { assertHrCode } from '../../common/auth/hr-door.service';
import { assertPayShown, endCodeSignIns, isPayHiddenFrom, PayHidden } from '../../common/auth/hidden-pay';
import { HrOffice } from '../../common/auth/hr-office.service';
import { assertMayTouchLogin } from '../../common/auth/pay-logins';
import { holdsPermission } from '../../common/auth/permission-catalog';
import { AuditService } from '../audit/audit.service';
import { throwDuplicateRecordConflict } from '../../common/errors/duplicate-conflict';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { verifyShopInTenant } from '../../common/utils/shop-access';
import { buildMeta, clampTake } from '../../common/utils/pagination';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { businessDate } from '../../common/utils/business-date';
import { companyTimeZone, companyToday } from '../../common/utils/tenant-today';
import { BankYes } from '../hr-notice/bank-yes.service';
import { bankYesMissing } from '../hr-notice/notice-refusals';
import { workingPeriod } from '../hr-setup/roster-day';
import { DocumentNumberService } from '../stock/document-number.service';
import { accountsAfter, addFirstAccounts, bringAccountsUpToDate, bringPersonUpToDate, type SentAccounts } from './account-store';
import { formatDay } from '../payroll/pay-lines';
import { askOwner, endWaiting, onlyOwnerNow, waitsForOwner } from '../payroll/changes/pay-changes';
import { assertDepartmentOpen } from './departments.service';
import { CreateEmployeeDto } from './dto/create-employee.dto';
import type { EmployeesExportedDto } from './dto/employees-exported.dto';
import { UpdateEmployeeDto } from './dto/update-employee.dto';
import { againWhenTaken, nextEmployeeCodes } from './employee-number';
import { hintOf, isFullAadhaar, isPlainField, numberLabel, openEmployeeSecret, saveSecret, SECRET_FIELDS, secretFields, shownNumber, typedNumber, type PlainField, type SecretField } from './employee-secrets';
import { realEmail } from '../../common/auth/no-email';
import { forgetPhones } from '../../common/auth/staff-phones';
import { followForm, startJob } from '../hr-job/employee-form';
import { noEmployee, under14 } from '../hr-job/job-refusals';
import { lockManagers, PERSON } from '../hr-job/job-store';
import { isUnder14 } from '../hr-job/under-14';
import { giveCreditsSoon } from '../hr-leave/leave-credits';
import { pickAgain } from '../hr-leave/request-moves';
import { assertUnchanged } from '../hr-setup/changed-meanwhile';
import { BEHIND_AN_IMPORT } from '../hr-setup/hr-setup-changes';
import { BANK_FIELDS, changedFields, recordHrChange, type HrChange } from './hr-history';
import { lastChange } from './last-change';
import { hasLeft, leavesWithoutDay } from './leaving';
import { assertGender, assertNoFullAadhaar, assertNoNewerField, assertWholeRelative } from './person-fields';

type EmployeeDuplicateRow = {
  id: string;
  name: string;
  employeeCode: string;
  isActive: boolean;
};

const duplicateSelect = { id: true, name: true, employeeCode: true, isActive: true } satisfies Prisma.EmployeeSelect;

const listSelect = {
  id: true,
  employeeCode: true,
  name: true,
  email: true,
  phone: true,
  designation: true,
  employmentType: true,
  status: true,
  joiningDate: true,
  department: { select: { id: true, name: true } },
  shop: { select: { id: true, shopName: true } },
  isActive: true,
  companyId: true,
  payHiddenAt: true,
} satisfies Prisma.EmployeeSelect;

/** Shown with payroll:read, changed with payroll:manage. */
export const PAY_FIELDS = ['payType', 'basicSalary'] as const;
/** Shown and changed with employee:private. */
export const PRIVATE_FIELDS = ['bankAccountName', 'bankAccountNumber', 'bankIfsc', 'upiId', 'panNumber', 'uanNumber', 'esiNumber', 'aadhaarLast4', 'idProofType', 'idProofNumber'] as const;

/** What the history keeps of an employee, besides the masked numbers. */
export const HISTORY_FIELDS = [
  'employeeCode', 'name', 'email', 'phone', 'dateOfBirth', 'gender', 'fatherOrHusbandName', 'fatherOrHusband', 'address', 'emergencyContact', 'departmentId', 'designation',
  'employmentType', 'joiningDate', 'exitDate', 'status', 'reportsToId', 'shopId', 'userId', 'payType', 'basicSalary',
  'bankAccountName', 'bankIfsc', 'upiId', 'idProofType', 'notes', 'isActive',
] as const;

/** What decides about somebody's pay, or whose record it is: nobody but the Owner changes these on their own record. */
const OWN_RECORD_FIELDS: ReadonlySet<string> = new Set([...PAY_FIELDS, ...PRIVATE_FIELDS, 'userId', 'joiningDate', 'exitDate', 'status', 'isActive']);
/** The same for these once the company has hr-people. */
const OWN_JOB_FIELDS: ReadonlySet<string> = new Set(['shopId', 'departmentId', 'designation', 'reportsToId', 'employmentType']);

const secretsSelect = { select: { kind: true, hint: true } } as const;
const savedInclude = {
  department: { select: { id: true, name: true } },
  shop: { select: { id: true, shopName: true } },
  secrets: secretsSelect,
} as const;

type Numbers = Record<SecretField, string | null>;
type PlainNumbers = Pick<Numbers, PlainField>;
type StoredEmployee = PlainNumbers & { payHiddenAt: Date | null; jobVersion: number; recordVersion: number; secrets: Pick<EmployeeSecret, 'kind' | 'hint'>[] };

/**
 * A plain number, which only the release before encryption writes. It is newer than a sealed one: every save here empties
 * the plain column. The start-up job moves it.
 */
const plainNumber = (employee: PlainNumbers, field: SecretField): string | null => (isPlainField(field) ? employee[field] : null);

/** The numbers of an employee as an answer shows them. */
function shownNumbers(employee: StoredEmployee): Numbers {
  return Object.fromEntries(secretFields.map((field) => {
    const plain = plainNumber(employee, field);
    const hint = plain ? hintOf(plain) : (employee.secrets.find(({ kind }) => kind === SECRET_FIELDS[field])?.hint ?? null);
    return [field, hint === null ? null : shownNumber(field, hint)];
  })) as Numbers;
}

const may = (user: RequestUser, permission: string) => holdsPermission(user.permissions ?? [], permission);

/** An employee as this person may see them: numbers masked, pay and private fields left out without the right. */
function present<T extends StoredEmployee & object>(user: RequestUser, employee: T) {
  // The version of the job is given by the job history.
  const { secrets: _secrets, payHiddenAt, jobVersion: _jobVersion, recordVersion: version, ...stored } = employee;
  const shown = { ...stored, ...shownNumbers(employee), version };
  const isHidden = isPayHiddenFrom(user, employee);
  const hidden = [...(may(user, 'payroll:read') && !isHidden ? [] : PAY_FIELDS), ...(may(user, 'employee:private') && !isHidden ? [] : PRIVATE_FIELDS)];
  for (const field of hidden) delete (shown as Record<string, unknown>)[field];
  // Whether, for people who would otherwise miss the pay; since when is nobody's business.
  return may(user, 'payroll:read') ? { ...shown, payHidden: payHiddenAt !== null } : shown;
}

/** In place of what was sent while it waits: the record keeps its bank details. */
const WITHOUT_BANK: SentAccounts = {};
/** Bank details that wait for the Owner, from today on. */
async function askForAccounts(tx: Prisma.TransactionClient, user: RequestUser, employeeId: string, accounts: Awaited<ReturnType<typeof accountsAfter>>, today: Date): Promise<void> {
  for (const { way, facts, changes } of accounts) {
    await askOwner(tx, user, { kind: way, employeeId, facts, day: today, reason: null, changes: [...changes, { field: 'from', from: null, to: formatDay(today) }] });
  }
}

@Injectable()
export class EmployeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly numbers: DocumentNumberService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
    private readonly bankYes: BankYes,
  ) {}

  async list(
    user: RequestUser,
    query: {
      search?: string;
      departmentId?: string;
      status?: EmployeeStatus;
      shopId?: string;
      state?: 'all' | 'active' | 'inactive';
      cursor?: string;
      take?: number;
    } = {},
  ) {
    const companyId = requireCompanyId(user);
    const take = clampTake(query.take);
    const search = query.search?.trim();
    const where: Prisma.EmployeeWhereInput = {
      companyId,
      ...(query.departmentId ? { departmentId: query.departmentId } : {}),
      ...(query.status ? { status: query.status } : {}),
      // An EXITED employee is not just an inactive row: the state filter only toggles isActive.
      ...(query.state && query.state !== 'all' ? { isActive: query.state === 'active' } : {}),
      ...(query.shopId ? { shopId: query.shopId } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { employeeCode: { contains: search, mode: 'insensitive' } },
              { email: { contains: search, mode: 'insensitive' } },
              { phone: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const rows = await this.prisma.employee.findMany({
      where,
      take: take + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      // The id makes the order total, so the cursor never skips or repeats people with the same name.
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: listSelect,
    });
    const { items, meta } = buildMeta(rows, take);
    const seesPay = may(user, 'payroll:read');
    return { data: items.map(({ payHiddenAt, ...item }) => ({ ...item, ...(seesPay ? { payHidden: payHiddenAt !== null } : {}) })), meta };
  }

  /** Head counts of the whole company, so a page never adds up only the rows it has loaded. */
  async summary(user: RequestUser) {
    const companyId = requireCompanyId(user);
    const working = { companyId, isActive: true, status: { not: EmployeeStatus.EXITED } };
    const [total, onNotice] = await Promise.all([
      this.prisma.employee.count({ where: working }),
      this.prisma.employee.count({ where: { ...working, status: EmployeeStatus.ON_NOTICE } }),
    ]);
    return { working: total, onNotice };
  }

  /** Without this line there is no file: it fails when the line cannot be kept. */
  async exported(user: RequestUser, { people, filters }: EmployeesExportedDto): Promise<void> {
    await this.audit.logRequired({ companyId: requireCompanyId(user), userId: user.id, action: AuditAction.EXPORT_REPORT, entityType: 'EMPLOYEE', newValues: { people, filters: { ...filters } } });
  }

  async get(user: RequestUser, id: string) {
    const stored = await this.load(user, id);
    const employee = present(user, stored);
    // Shown beside the ID number, to the same people.
    const seesNumber = 'idProofNumber' in employee && employee.idProofNumber;
    // A login of the phone app has no email; its placeholder is nothing to show.
    return { ...employee, ...(seesNumber && { hasFullAadhaar: await this.hasFullAadhaar(stored) }), user: employee.user && { ...employee.user, email: realEmail(employee.user.email) } };
  }

  /** Whether the other ID is a whole Aadhaar number from before they were refused. */
  private async hasFullAadhaar(employee: PlainNumbers & { id: string }): Promise<boolean> {
    try {
      const number = await this.wholeNumber(this.prisma, employee, 'idProofNumber');
      return !!number && isFullAadhaar(number);
    } catch {
      // Without the key the person is still shown; nobody can see or shorten the number then.
      return false;
    }
  }

  private async wholeNumber(db: Prisma.TransactionClient, employee: PlainNumbers & { id: string }, field: SecretField): Promise<string | null> {
    const row = await db.employeeSecret.findUnique({ where: { employeeId_kind: { employeeId: employee.id, kind: SECRET_FIELDS[field] } } });
    return plainNumber(employee, field) ?? (row && openEmployeeSecret(row));
  }

  private async load(user: RequestUser, id: string) {
    const companyId = requireCompanyId(user);
    const item = await this.prisma.employee.findUnique({
      where: { id },
      include: {
        department: { select: { id: true, name: true } },
        shop: { select: { id: true, shopName: true } },
        reportsTo: { select: { id: true, name: true, employeeCode: true } },
        directReports: { select: { id: true, name: true, employeeCode: true } },
        user: { select: { id: true, name: true, email: true } },
        secrets: secretsSelect,
      },
    });
    if (!item || item.companyId !== companyId) throw new NotFoundException('Employee not found');
    return item;
  }

  /** Shows one full number. The entry in the log comes first: without it, no number. */
  async reveal(user: RequestUser, id: string, field: SecretField) {
    const companyId = requireCompanyId(user);
    const employee = await this.load(user, id);
    assertPayShown(user, employee);
    const value = await this.wholeNumber(this.prisma, employee, field);
    if (!value) throw new NotFoundException(`No ${numberLabel(field)} is saved for this employee`);
    await this.prisma.$transaction((tx) => recordHrChange(tx, user, { action: 'NUMBER_SHOWN', employeeId: id, changes: [{ field }] }));
    await this.audit.logRequired({
      companyId, userId: user.id, action: AuditAction.SECRET_ACCESSED, entityType: 'EMPLOYEE', entityId: id, newValues: { shown: field },
    });
    return { value };
  }

  /** Pay and private fields need their own right. A new employee may carry the form's empty values for them. */
  private assertMaySend(user: RequestUser, dto: UpdateEmployeeDto, isNew: boolean) {
    const sent = (field: keyof UpdateEmployeeDto) =>
      dto[field] !== undefined && !(isNew && (dto[field] === null || dto[field] === '' || (field === 'payType' && dto[field] === 'MONTHLY')));
    if (PAY_FIELDS.some(sent) && !may(user, 'payroll:manage')) {
      throw new ForbiddenException('You may not change what an employee is paid');
    }
    if (PRIVATE_FIELDS.some(sent) && !may(user, 'employee:private')) {
      throw new ForbiddenException('You may not change bank details or ID numbers of employees');
    }
  }

  /** Saves the numbers that were sent, and returns them as they are shown, for the history. */
  private async saveNumbers(tx: Prisma.TransactionClient, companyId: string, employeeId: string, dto: Partial<Numbers>) {
    const saved: Partial<Numbers> = {};
    for (const field of secretFields) {
      if (dto[field] === undefined) continue;
      const hint = await saveSecret(tx, { companyId, employeeId }, SECRET_FIELDS[field], typedNumber(field, dto[field]));
      saved[field] = hint === null ? null : shownNumber(field, hint);
    }
    return saved;
  }

  /** What only the newer parts of HR save, and what they refuse. `before`: the person as they are stored. */
  private assertNewerRules(hasPeopleParts: boolean, dto: UpdateEmployeeDto, before: { gender: string | null } | null) {
    if (!hasPeopleParts) return assertNoNewerField(dto);
    assertGender(dto.gender, before?.gender ?? null);
    assertNoFullAadhaar(dto.idProofNumber);
  }

  async create(user: RequestUser, dto: CreateEmployeeDto) {
    const companyId = requireCompanyId(user);
    this.assertMaySend(user, dto, true);
    const rules = await this.hrOffice.rulesFor(user);
    rules.assertMayChangePeople();
    // The same rule as for an existing record: only the Owner says whose it is.
    rules.assertNotOwn({ id: null, userId: dto.userId ?? null });
    if (rules.isOn) await assertMayTouchLogin(this.prisma, user, dto.userId);
    const waits = BANK_FIELDS.some((field) => dto[field]) ? await waitsForOwner(this.prisma, this.hrOffice, user) : 'COUNTS';
    if (BANK_FIELDS.some((field) => dto[field])) {
      assertHrCode(user);
      // Nobody can have said yes before they are on file.
      if (await this.bankYes.isNeeded(companyId)) throw bankYesMissing('Save the person without a bank account first. Then record their yes for it, and enter the account after that.');
      if (waits === 'OWNER_ONLY') throw onlyOwnerNow();
    }
    const bank = waits === 'COUNTS' ? dto : WITHOUT_BANK;
    const name = dto.name.trim();
    const manualCode = dto.employeeCode?.trim();
    const joiningDate = this.toDate(dto.joiningDate);
    const exitDate = this.toDate(dto.exitDate);
    const writeToday = leavesWithoutDay(null, { status: dto.status ?? 'ACTIVE', isActive: dto.isActive ?? true, exitDate });
    if ((dto.isActive ?? true) && (dto.status ?? 'ACTIVE') === 'ACTIVE') await this.assertNotLeftYet(companyId, exitDate);
    this.assertLeavesAfterJoining(joiningDate, exitDate);
    const hasPeopleParts = await this.hrOffice.hasPeoplePartsIn(companyId);
    this.assertNewerRules(hasPeopleParts, dto, null);
    const relative = { fatherOrHusbandName: dto.fatherOrHusbandName?.trim() || null, fatherOrHusband: dto.fatherOrHusband ?? null };
    assertWholeRelative(relative);
    if (hasPeopleParts) this.assertOldEnough({ dateOfBirth: this.toDate(dto.dateOfBirth), joiningDate }, await companyToday(this.prisma, companyId));
    if (dto.shopId) await verifyShopInTenant(this.prisma, user, dto.shopId);
    const reportsToId = await this.verifyReportsTo(companyId, dto.reportsToId ?? undefined);
    const userId = await this.verifyLinkedUser(companyId, dto.userId ?? undefined, null);

    if (manualCode) await this.assertCodeFree(companyId, manualCode, user);

    let attemptedCode = manualCode ?? '';
    try {
      const created = await againWhenTaken(manualCode ? 1 : 3, () => runSerializableTxWithRetry(this.prisma, async (tx) => {
        await assertDepartmentOpen(tx, companyId, dto.departmentId);
        // Again on every attempt: a retry has undone the counter, so the number before is not counted any more.
        const employeeCode = manualCode || (await this.nextEmployeeCode(tx, user, companyId));
        attemptedCode = employeeCode;

        const added = await tx.employee.create({
          data: {
            companyId,
            employeeCode,
            name,
            email: dto.email?.toLowerCase?.() ?? null,
            phone: dto.phone ?? null,
            dateOfBirth: this.toDate(dto.dateOfBirth),
            gender: dto.gender ?? null,
            ...relative,
            address: dto.address ?? null,
            emergencyContact: dto.emergencyContact ?? null,
            idProofType: dto.idProofType ?? null,
            departmentId: dto.departmentId ?? null,
            designation: dto.designation ?? null,
            employmentType: dto.employmentType ?? 'FULL_TIME',
            joiningDate,
            exitDate: writeToday ? await companyToday(tx, companyId) : exitDate,
            status: dto.status ?? 'ACTIVE',
            reportsToId: reportsToId ?? null,
            shopId: dto.shopId ?? null,
            userId: userId ?? null,
            payType: dto.payType ?? 'MONTHLY',
            basicSalary:
              dto.basicSalary === undefined || dto.basicSalary === null
                ? null
                : new Prisma.Decimal(dto.basicSalary),
            bankAccountName: bank.bankAccountName ?? null,
            bankIfsc: bank.bankIfsc?.toUpperCase?.() ?? null,
            upiId: bank.upiId ?? null,
            notes: dto.notes ?? null,
            isActive: dto.isActive ?? true,
            createdById: user.id,
          },
          select: PERSON,
        });
        await startJob(tx, added, user);
        const numbers = await this.saveNumbers(tx, companyId, added.id, { ...dto, bankAccountNumber: bank.bankAccountNumber });
        if (waits === 'WAITS') await askForAccounts(tx, user, added.id, await accountsAfter(tx, { companyId, employeeId: added.id }, dto), await companyToday(tx, companyId));
        else if (BANK_FIELDS.some((field) => dto[field])) {
          const now = new Date();
          await addFirstAccounts(tx, { companyId, employeeId: added.id }, await companyToday(tx, companyId, now), { id: user.id, now });
        }
        const stored = await tx.employee.findUniqueOrThrow({ where: { id: added.id }, include: savedInclude });
        const changes = [
          ...changedFields({}, stored, HISTORY_FIELDS),
          ...changedFields<Partial<Numbers>>({}, numbers, secretFields),
        ];
        await recordHrChange(tx, user, { action: 'EMPLOYEE_ADDED', employeeId: added.id, changes });
        return stored;
      }));
      await this.auditEmployee(user, AuditAction.CREATE, created.id, []);
      await giveCreditsSoon(this.prisma, companyId, [created.id]);
      return { ...present(user, created), sameNameAs: await this.sameNameAs(companyId, created), ...(waits === 'WAITS' && { bankWaits: true }) };
    } catch (error) {
      await this.explainTakenValue(error, user, companyId, { employeeCode: attemptedCode, userId });
      throw error;
    }
  }

  async update(user: RequestUser, id: string, dto: UpdateEmployeeDto) {
    const companyId = requireCompanyId(user);
    this.assertMaySend(user, dto, false);
    const rules = await this.hrOffice.rulesFor(user);
    rules.assertMayChangePeople();
    const hasPeopleParts = await this.hrOffice.hasPeoplePartsIn(companyId);
    const existing = await this.load(user, id);
    if (dto.shopId) await verifyShopInTenant(this.prisma, user, dto.shopId);
    const reportsToId = await this.verifyReportsTo(companyId, dto.reportsToId, existing.id);
    const userId = await this.verifyLinkedUser(companyId, dto.userId, existing.id);

    const joiningDate = dto.joiningDate === undefined ? undefined : this.toDate(dto.joiningDate);
    const exitDate = dto.exitDate === undefined ? undefined : this.toDate(dto.exitDate);
    const lastDay = exitDate === undefined ? existing.exitDate : exitDate;
    const wasWorking = existing.isActive && existing.status === 'ACTIVE';
    const isWorking = (dto.isActive ?? existing.isActive) && (dto.status ?? existing.status) === 'ACTIVE';
    const takenBack = hasLeft(existing) && !hasLeft({ status: dto.status ?? existing.status, isActive: dto.isActive ?? existing.isActive });
    // Taken back on the day they left: that last day is still there, and from tomorrow on they would count as gone.
    if (takenBack || (isWorking && !wasWorking)) await this.assertNotLeftYet(companyId, lastDay, takenBack && exitDate === undefined);
    // Only when a date is sent: a record that was stored the wrong way round must stay editable.
    if (joiningDate !== undefined || exitDate !== undefined) {
      this.assertLeavesAfterJoining(joiningDate === undefined ? existing.joiningDate : joiningDate, lastDay);
    }

    const employeeCode = this.changedCode(dto.employeeCode, existing.employeeCode);
    if (employeeCode) await this.assertCodeFree(companyId, employeeCode, user, id);

    const needsBankYes = BANK_FIELDS.some((field) => dto[field]) && (await this.bankYes.isNeeded(companyId));
    const who = { companyId, employeeId: id };
    const sendsBank = BANK_FIELDS.some((field) => dto[field] !== undefined);
    // An account whose day has come goes into the record first, or this edit would change the one before it. In a transaction
    // of its own, so that it stays when the edit is refused: the page that is loaded again has to show the new account.
    if (sendsBank) await bringPersonUpToDate(this.prisma, who);
    const waits = sendsBank ? await waitsForOwner(this.prisma, this.hrOffice, user) : 'COUNTS';
    const bank = waits === 'COUNTS' ? dto : WITHOUT_BANK;
    const { employee, changes, bankWaits } = await this.prisma.$transaction(async (tx) => {
      // Also without another manager: a last day can take back a coming one.
      if (hasPeopleParts) await lockManagers(tx, companyId);
      // One edit at a time, and none while the start-up job moves this person's numbers. The record is read again under
      // the lock, or the history could name this person for a change somebody else made a moment ago.
      await tx.$queryRaw`SELECT id FROM employees WHERE id = ${id}::uuid FOR UPDATE`;
      const clock = { now: new Date(), timeZone: await companyTimeZone(tx, companyId) };
      const today = businessDate(clock.now, clock.timeZone);
      // Again under the lock: midnight can have come since, or another change.
      if (sendsBank) await bringAccountsUpToDate(tx, who, today, { id: null, now: clock.now });
      const current = await tx.employee.findUniqueOrThrow({ where: { id }, include: { secrets: secretsSelect } });
      if (hasPeopleParts && dto.version !== undefined && dto.version !== current.recordVersion) await assertUnchanged(tx, dto.version, { version: current.recordVersion, ...(await lastChange(tx, who)) });
      const isHidden = isPayHiddenFrom(user, current);
      // By what is sent, not by what differs: otherwise the answer would say whether a guess is right.
      if (isHidden && [...PAY_FIELDS, ...PRIVATE_FIELDS].some((field) => dto[field] !== undefined)) throw new PayHidden();
      this.assertNewerRules(hasPeopleParts, dto, current);
      // The form sends every field, and somebody who left keeps a department that is in the archive now.
      if (dto.departmentId !== current.departmentId) await assertDepartmentOpen(tx, companyId, dto.departmentId);
      const { status = current.status, isActive = current.isActive } = dto;
      const writeToday = leavesWithoutDay(current, { status, isActive, exitDate: exitDate === undefined ? current.exitDate : exitDate });
      const accounts = waits === 'COUNTS' ? [] : await accountsAfter(tx, who, dto);
      if (accounts.length) {
        assertHrCode(user);
        rules.assertNotOwn(current, { withJob: hasPeopleParts });
        if (needsBankYes && accounts.some(({ facts }) => facts.sealed || facts.upiId)) await this.bankYes.assertGiven(tx, companyId, id);
        if (waits === 'OWNER_ONLY') throw onlyOwnerNow();
        await askForAccounts(tx, user, id, accounts, today);
      }
      const numbers = await this.saveNumbers(tx, companyId, id, { ...dto, bankAccountNumber: bank.bankAccountNumber });
      const employee = await tx.employee.update({
      where: { id },
      data: {
        employeeCode,
        name: dto.name?.trim(),
        // null clears the field; undefined leaves it unchanged.
        email: dto.email === null ? null : dto.email?.toLowerCase?.(),
        phone: dto.phone,
        dateOfBirth: dto.dateOfBirth === undefined ? undefined : this.toDate(dto.dateOfBirth),
        gender: dto.gender,
        fatherOrHusbandName: dto.fatherOrHusbandName === undefined ? undefined : dto.fatherOrHusbandName?.trim() || null,
        fatherOrHusband: dto.fatherOrHusband,
        address: dto.address,
        emergencyContact: dto.emergencyContact,
        idProofType: dto.idProofType,
        // The number itself is sealed by saveNumbers; an old plain one must go when it is replaced.
        idProofNumber: dto.idProofNumber === undefined ? undefined : null,
        departmentId: dto.departmentId,
        designation: dto.designation,
        employmentType: dto.employmentType,
        joiningDate,
        exitDate: writeToday ? today : exitDate,
        status: dto.status,
        reportsToId,
        shopId: dto.shopId,
        userId,
        payType: dto.payType,
        basicSalary:
          dto.basicSalary === undefined
            ? undefined
            : dto.basicSalary === null
              ? null
              : new Prisma.Decimal(dto.basicSalary),
        bankAccountName: bank.bankAccountName,
        bankAccountNumber: bank.bankAccountNumber === undefined ? undefined : null,
        bankIfsc: bank.bankIfsc === null ? null : bank.bankIfsc?.toUpperCase?.(),
        upiId: bank.upiId,
        notes: dto.notes,
        isActive: dto.isActive,
        updatedById: user.id,
      },
      include: savedInclude,
      });
      // Nobody who works here has one from the archive.
      if (hasPeopleParts && !workingPeriod(current, today, null) && workingPeriod(employee, today, null)) await assertDepartmentOpen(tx, companyId, employee.departmentId);
      const before = shownNumbers(current);
      const changes: HrChange[] = [
        ...changedFields(current, employee, HISTORY_FIELDS),
        // The end of a number says nothing about the rest; the four digits of Aadhaar are all there is.
        ...secretFields.filter((field) => field in numbers && !((field === 'aadhaarLast4' || before[field] === null) && before[field] === numbers[field])).map((field) => ({ field, from: before[field], to: numbers[field] })),
      ];
      if (changes.some(({ field }) => field === 'fatherOrHusbandName' || field === 'fatherOrHusband')) assertWholeRelative(employee);
      const ofAge = changes.find(({ field }) => field === 'dateOfBirth' || field === 'joiningDate');
      if (hasPeopleParts && ofAge) this.assertOldEnough(employee, today, ofAge.field);
      // By what really changed, because the form sends every field. Before and after: a login can be put on or taken off.
      if (changes.some(({ field }) => OWN_RECORD_FIELDS.has(field) || (hasPeopleParts && OWN_JOB_FIELDS.has(field)))) [current, employee].forEach((record) => rules.assertNotOwn(record, { withJob: hasPeopleParts }));
      const bankChanges = changes.filter(({ field }) => (BANK_FIELDS as readonly string[]).includes(field));
      if (bankChanges.length) assertHrCode(user);
      if (needsBankYes && bankChanges.some(({ to }) => to)) await this.bankYes.assertGiven(tx, companyId, id);
      if (bankChanges.length) await bringAccountsUpToDate(tx, who, today, { id: user.id, now: clock.now });
      // A newer account counts now, so an older one must not be confirmed over it.
      for (const way of new Set(bankChanges.map(({ field }) => (field === 'upiId' ? 'UPI' : 'BANK')))) await endWaiting(tx, { employeeId: id, way }, user);
      // The number and the link decide who gets in with the phone app.
      if (isHidden && changes.some(({ field }) => field === 'phone' || field === 'userId')) throw new PayHidden();
      if (rules.isOn && changes.some(({ field }) => field === 'phone' || field === 'userId')) {
        for (const userId of new Set([current.userId, employee.userId])) await assertMayTouchLogin(tx, user, userId);
      }
      // A code of HR, or a sign-in that began with one, must not come back with the login.
      if (current.payHiddenAt && employee.userId && employee.userId !== current.userId) await endCodeSignIns(tx, companyId, id, employee.userId);
      const wroteAgain = await followForm(tx, this.prisma, { before: current, after: employee, clock, user, isStrict: hasPeopleParts });
      if (current.userId && current.userId !== employee.userId) {
        await forgetPhones(tx, { companyId, employeeId: id, userId: current.userId });
        await pickAgain(tx, companyId, { approverId: current.userId });
      }
      const { recordVersion } = changes.length ? await this.keepChange(tx, user, id, changes) : employee;
      // A change that was entered for today may just have reached the record.
      return { employee: { ...(wroteAgain ? await tx.employee.findUniqueOrThrow({ where: { id }, include: savedInclude }) : employee), recordVersion }, changes, bankWaits: accounts.length > 0 };
    }, BEHIND_AN_IMPORT).catch(async (error: unknown) => {
      await this.explainTakenValue(error, user, companyId, { employeeCode, userId }, id);
      throw error;
    });

    // Moving a person out of ACTIVE is a notable change for the audit trail.
    if (dto.status && dto.status !== existing.status) {
      await this.audit.logTenant(user, {
        action: AuditAction.UPDATE,
        entityType: 'EMPLOYEE_STATUS',
        entityId: id,
        oldValues: { status: existing.status },
        newValues: { status: employee.status, name: employee.name },
      });
    }
    if (changes.length) await this.auditEmployee(user, AuditAction.UPDATE, id, changes.map(({ field }) => field));
    if (changes.some(({ field }) => field === 'joiningDate')) await giveCreditsSoon(this.prisma, companyId, [id]);
    return { ...present(user, employee), sameNameAs: await this.sameNameAs(companyId, employee), ...(bankWaits && { bankWaits }) };
  }

  /**
   * Keeps the last four digits of a whole Aadhaar number that was saved as another ID, and nothing else of it. For one
   * person each time, when HR says so: the register may need the number, so the server never does it by itself.
   */
  async keepLastFour(user: RequestUser, id: string) {
    const companyId = requireCompanyId(user);
    const rules = await this.hrOffice.rulesFor(user);
    rules.assertMayChangePeople();
    const isShorter = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM employees WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
      const current = await tx.employee.findFirst({ where: { id, companyId }, include: { secrets: secretsSelect } });
      if (!current) throw noEmployee();
      assertPayShown(user, current);
      rules.assertNotOwn(current);
      const number = await this.wholeNumber(tx, current, 'idProofNumber');
      // Pressed twice, or changed by somebody else meanwhile: there is nothing left to shorten.
      if (!number || !isFullAadhaar(number)) return false;
      const before = shownNumbers(current);
      const saved = await this.saveNumbers(tx, companyId, id, { idProofNumber: null, aadhaarLast4: number.replace(/\D/g, '').slice(-4) });
      await tx.employee.update({ where: { id }, data: { idProofNumber: null, idProofType: null, updatedById: user.id } });
      await this.keepChange(tx, user, id, changedFields({ ...before, idProofType: current.idProofType }, { ...before, ...saved, idProofType: null }, ['aadhaarLast4', 'idProofType', 'idProofNumber']));
      return true;
    });
    if (isShorter) await this.auditEmployee(user, AuditAction.UPDATE, id, ['aadhaarLast4', 'idProofType', 'idProofNumber']);
    return this.get(user, id);
  }

  private async keepChange(tx: Prisma.TransactionClient, user: RequestUser, id: string, changes: HrChange[]) {
    await recordHrChange(tx, user, { action: 'EMPLOYEE_CHANGED', employeeId: id, changes });
    return tx.employee.update({ where: { id }, data: { recordVersion: { increment: 1 } }, select: { recordVersion: true } });
  }

  /** The general log says that something changed and which fields. The values are in the HR history only. */
  private auditEmployee(user: RequestUser, action: AuditAction, id: string, fields: string[]) {
    return this.audit.logTenant(user, {
      action,
      entityType: 'EMPLOYEE',
      entityId: id,
      ...(fields.length ? { newValues: { changedFields: fields } } : {}),
    });
  }

  async listShops(user: RequestUser) {
    const companyId = requireCompanyId(user);
    return this.prisma.shop.findMany({ where: { companyId, isActive: true }, orderBy: { shopName: 'asc' }, select: { id: true, shopNumber: true, shopName: true } });
  }

  private toDate(value: string | null | undefined): Date | null {
    if (value === undefined || value === null) return null;
    return value === '' ? null : new Date(value);
  }

  /**
   * Someone who works again needs their old last day cleared, or payroll and the roster leave them out from that day on.
   * With `orToday` a last day of today is refused as well.
   */
  private async assertNotLeftYet(companyId: string, exitDate: Date | null, orToday = false) {
    if (!exitDate) return;
    const today = await companyToday(this.prisma, companyId);
    const isToday = exitDate.getTime() === today.getTime();
    if (exitDate > today || (isToday && !orToday)) return;
    throw new ConflictException({
      message: `The last working day is ${isToday ? 'today' : 'in the past'}. Clear it or choose a later one.`,
      code: 'LAST_DAY_IN_PAST',
    });
  }

  private assertOldEnough({ dateOfBirth, joiningDate }: { dateOfBirth: Date | null; joiningDate: Date | null }, today: Date, field = 'dateOfBirth') {
    if (isUnder14(dateOfBirth, joiningDate ?? today)) throw under14(field);
  }

  private assertLeavesAfterJoining(joiningDate: Date | null, exitDate: Date | null) {
    if (joiningDate && exitDate && exitDate < joiningDate) {
      throw new BadRequestException('exitDate must not be before the joining date');
    }
  }

  private throwEmployeeDuplicate(user: RequestUser, existing: EmployeeDuplicateRow): never {
    throwDuplicateRecordConflict(
      `Employee "${existing.name}" (${existing.employeeCode}) already exists in this organisation.`,
      {
        recordId: existing.id,
        recordCode: existing.employeeCode,
        recordName: existing.name,
        entity: 'Employee',
        listPath: '/employees',
        isArchived: !existing.isActive,
      },
      {
        userId: user.id,
        userEmail: user.email,
        shopId: user.shopId,
        companyId: user.companyId,
      },
    );
  }

  /** One employee per number, per company (an archived one still blocks its number). */
  private async assertCodeFree(companyId: string, employeeCode: string, user: RequestUser, selfId?: string) {
    const existing = await this.prisma.employee.findFirst({
      where: { companyId, employeeCode, ...(selfId ? { id: { not: selfId } } : {}) },
      select: duplicateSelect,
    });
    if (existing) this.throwEmployeeDuplicate(user, existing);
  }

  /** The number to save, or undefined when it was not sent or is the one the employee already has. */
  private changedCode(sent: string | null | undefined, current: string): string | undefined {
    if (sent === undefined) return undefined;
    const employeeCode = sent?.trim();
    if (!employeeCode) throw new BadRequestException('The employee number cannot be empty');
    return employeeCode === current ? undefined : employeeCode;
  }

  /** Another request can take a number or a login between the check and the save: answer as the check would have. */
  private async explainTakenValue(
    error: unknown,
    user: RequestUser,
    companyId: string,
    saved: { employeeCode?: string; userId?: string | null },
    selfId?: string,
  ) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) return;
    if (saved.employeeCode) await this.assertCodeFree(companyId, saved.employeeCode, user, selfId);
    await this.verifyLinkedUser(companyId, saved.userId, selfId);
  }

  /** Two people may share a name. The others are returned so HR can notice a person entered twice. */
  private sameNameAs(companyId: string, employee: { id: string; name: string }): Promise<EmployeeDuplicateRow[]> {
    return this.prisma.employee.findMany({
      where: { companyId, id: { not: employee.id }, name: { equals: employee.name, mode: 'insensitive' } },
      orderBy: { employeeCode: 'asc' },
      take: 5,
      select: duplicateSelect,
    });
  }

  /** The next free EMP number: counts per organisation, so two locations never clash, and skips numbers typed by hand. */
  private async nextEmployeeCode(tx: Prisma.TransactionClient, user: RequestUser, companyId: string) {
    const isTaken = async (employeeCode: string) =>
      (await tx.employee.findFirst({ where: { companyId, employeeCode }, select: { id: true } })) !== null;
    return (await nextEmployeeCodes(tx, this.numbers, { user, companyId, count: 1, isTaken }))[0];
  }

  /** Undefined (not sent) and null (clear) come back as they are: turning one into the other would lose the manager. */
  private async verifyReportsTo(companyId: string, reportsToId?: string | null, selfId?: string) {
    if (reportsToId === undefined || reportsToId === null) return reportsToId;
    if (reportsToId === selfId) {
      throw new BadRequestException('An employee cannot report to themselves');
    }
    const manager = await this.prisma.employee.findFirst({
      where: { id: reportsToId, companyId },
      select: { id: true },
    });
    if (!manager) {
      throw new BadRequestException('The manager must belong to your organisation');
    }
    return manager.id;
  }

  /** Like verifyReportsTo, undefined and null come back as they are. A login is one employee per company. */
  private async verifyLinkedUser(
    companyId: string,
    userId?: string | null,
    selfId?: string | null,
  ) {
    if (userId === undefined || userId === null) return userId;
    const membership = await this.prisma.companyMembership.findFirst({
      where: { userId, companyId, removedAt: null },
      select: { id: true },
    });
    if (!membership) {
      throw new BadRequestException('The linked login must belong to this organisation');
    }
    const alreadyLinked = await this.prisma.employee.findFirst({
      where: { userId, companyId, ...(selfId ? { id: { not: selfId } } : {}) },
      select: { id: true, name: true },
    });
    if (alreadyLinked) {
      throw new BadRequestException(`That login is already linked to ${alreadyLinked.name}`);
    }
    return userId;
  }
}
