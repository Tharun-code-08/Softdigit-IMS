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
import { companyToday } from '../../common/utils/tenant-today';
import { BankYes } from '../hr-notice/bank-yes.service';
import { bankYesMissing } from '../hr-notice/notice-refusals';
import { DocumentNumberService } from '../stock/document-number.service';
import { CreateEmployeeDto } from './dto/create-employee.dto';
import { UpdateEmployeeDto } from './dto/update-employee.dto';
import { hintOf, maskNumber, openEmployeeSecret, saveSecret, SECRET_FIELDS, typedNumber, type SecretField } from './employee-secrets';
import { realEmail } from '../../common/auth/no-email';
import { forgetPhones } from '../../common/auth/staff-phones';
import { keepHomeShop, startHomeShop } from './home-shop';
import { changedFields, recordHrChange } from './hr-history';
import { hasLeft, leavesWithoutDay } from './leaving';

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
export const PRIVATE_FIELDS = ['bankAccountName', 'bankAccountNumber', 'bankIfsc', 'upiId', 'idProofType', 'idProofNumber'] as const;
const SECRET_LABELS: Record<SecretField, string> = { bankAccountNumber: 'Account number', idProofNumber: 'ID number' };

/** What the history keeps of an employee, besides the masked numbers. */
export const HISTORY_FIELDS = [
  'employeeCode', 'name', 'email', 'phone', 'dateOfBirth', 'gender', 'address', 'emergencyContact', 'departmentId', 'designation',
  'employmentType', 'joiningDate', 'exitDate', 'status', 'reportsToId', 'shopId', 'userId', 'payType', 'basicSalary',
  'bankAccountName', 'bankIfsc', 'upiId', 'idProofType', 'notes', 'isActive',
] as const;

/** Where the salary goes: a change needs a fresh code. */
const BANK_FIELDS = ['bankAccountName', 'bankAccountNumber', 'bankIfsc', 'upiId'] as const;

/** What decides about somebody's pay, or whose record it is: nobody but the Owner changes these on their own record. */
const OWN_RECORD_FIELDS: ReadonlySet<string> = new Set([...PAY_FIELDS, ...PRIVATE_FIELDS, 'userId', 'joiningDate', 'exitDate', 'status', 'isActive']);

const secretsSelect = { select: { kind: true, hint: true } } as const;
const savedInclude = {
  department: { select: { id: true, name: true } },
  shop: { select: { id: true, shopName: true } },
  secrets: secretsSelect,
} as const;

type StoredEmployee = { bankAccountNumber: string | null; idProofNumber: string | null; payHiddenAt: Date | null; secrets: Pick<EmployeeSecret, 'kind' | 'hint'>[] };

/**
 * The masked number of a field. A plain one, which only the release before encryption writes, is newer than a sealed one:
 * every save here empties the plain column. The start-up job moves it.
 */
function maskedNumber(employee: StoredEmployee, field: SecretField): string | null {
  const hint = employee[field] ? hintOf(employee[field]) : (employee.secrets.find((secret) => secret.kind === SECRET_FIELDS[field])?.hint ?? null);
  return hint === null ? null : maskNumber(hint);
}

const may = (user: RequestUser, permission: string) => holdsPermission(user.permissions ?? [], permission);

/** An employee as this person may see them: numbers masked, pay and private fields left out without the right. */
function present<T extends StoredEmployee & object>(user: RequestUser, employee: T) {
  const { secrets: _secrets, payHiddenAt, ...shown } = {
    ...employee,
    bankAccountNumber: maskedNumber(employee, 'bankAccountNumber'),
    idProofNumber: maskedNumber(employee, 'idProofNumber'),
  };
  const isHidden = isPayHiddenFrom(user, employee);
  const hidden = [...(may(user, 'payroll:read') && !isHidden ? [] : PAY_FIELDS), ...(may(user, 'employee:private') && !isHidden ? [] : PRIVATE_FIELDS)];
  for (const field of hidden) delete (shown as Record<string, unknown>)[field];
  // Whether, for people who would otherwise miss the pay; since when is nobody's business.
  return may(user, 'payroll:read') ? { ...shown, payHidden: payHiddenAt !== null } : shown;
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

  async get(user: RequestUser, id: string) {
    const employee = present(user, await this.load(user, id));
    // A login of the phone app has no email; its placeholder is nothing to show.
    return { ...employee, user: employee.user && { ...employee.user, email: realEmail(employee.user.email) } };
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
    const kind = SECRET_FIELDS[field];
    const row = await this.prisma.employeeSecret.findUnique({ where: { employeeId_kind: { employeeId: id, kind } } });
    const value = employee[field] ?? (row && openEmployeeSecret(row));
    if (!value) throw new NotFoundException(`No ${SECRET_LABELS[field].toLowerCase()} is saved for this employee`);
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

  /** Saves the numbers that were sent, and returns them masked for the history. */
  private async saveNumbers(tx: Prisma.TransactionClient, companyId: string, employeeId: string, dto: UpdateEmployeeDto) {
    const saved: Partial<Record<SecretField, string | null>> = {};
    for (const field of Object.keys(SECRET_FIELDS) as SecretField[]) {
      if (dto[field] === undefined) continue;
      const hint = await saveSecret(tx, { companyId, employeeId }, SECRET_FIELDS[field], typedNumber(SECRET_LABELS[field], dto[field] ?? null));
      saved[field] = hint === null ? null : maskNumber(hint);
    }
    return saved;
  }

  async create(user: RequestUser, dto: CreateEmployeeDto) {
    const companyId = requireCompanyId(user);
    this.assertMaySend(user, dto, true);
    const rules = await this.hrOffice.rulesFor(user);
    rules.assertMayChangePeople();
    // The same rule as for an existing record: only the Owner says whose it is.
    rules.assertNotOwn({ id: null, userId: dto.userId ?? null });
    if (rules.isOn) await assertMayTouchLogin(this.prisma, user, dto.userId);
    if (BANK_FIELDS.some((field) => dto[field])) {
      assertHrCode(user);
      // Nobody can have said yes before they are on file.
      if (await this.bankYes.isNeeded(companyId)) throw bankYesMissing('Save the person without a bank account first. Then record their yes for it, and enter the account after that.');
    }
    const name = dto.name.trim();
    const manualCode = dto.employeeCode?.trim();
    const joiningDate = this.toDate(dto.joiningDate);
    const exitDate = this.toDate(dto.exitDate);
    const writeToday = leavesWithoutDay(null, { status: dto.status ?? 'ACTIVE', isActive: dto.isActive ?? true, exitDate });
    if ((dto.isActive ?? true) && (dto.status ?? 'ACTIVE') === 'ACTIVE') await this.assertNotLeftYet(companyId, exitDate);
    this.assertLeavesAfterJoining(joiningDate, exitDate);
    if (dto.shopId) await verifyShopInTenant(this.prisma, user, dto.shopId);
    await this.verifyDepartmentInTenant(companyId, dto.departmentId ?? undefined);
    const reportsToId = await this.verifyReportsTo(companyId, dto.reportsToId ?? undefined);
    const userId = await this.verifyLinkedUser(companyId, dto.userId ?? undefined, null);

    if (manualCode) await this.assertCodeFree(companyId, manualCode, user);

    let attemptedCode = manualCode ?? '';
    try {
      const created = await runSerializableTxWithRetry(this.prisma, async (tx) => {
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
            bankAccountName: dto.bankAccountName ?? null,
            bankIfsc: dto.bankIfsc?.toUpperCase?.() ?? null,
            upiId: dto.upiId ?? null,
            notes: dto.notes ?? null,
            isActive: dto.isActive ?? true,
            createdById: user.id,
          },
          select: { id: true, companyId: true, shopId: true },
        });
        await startHomeShop(tx, added);
        const numbers = await this.saveNumbers(tx, companyId, added.id, dto);
        const stored = await tx.employee.findUniqueOrThrow({ where: { id: added.id }, include: savedInclude });
        const changes = [
          ...changedFields({}, stored, HISTORY_FIELDS),
          ...changedFields<typeof numbers>({}, numbers, ['bankAccountNumber', 'idProofNumber']),
        ];
        await recordHrChange(tx, user, { action: 'EMPLOYEE_ADDED', employeeId: added.id, changes });
        return stored;
      });
      await this.auditEmployee(user, AuditAction.CREATE, created.id, []);
      return { ...present(user, created), sameNameAs: await this.sameNameAs(companyId, created) };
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
    const existing = await this.load(user, id);
    if (dto.shopId) await verifyShopInTenant(this.prisma, user, dto.shopId);
    await this.verifyDepartmentInTenant(companyId, dto.departmentId);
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
    const { employee, changes } = await this.prisma.$transaction(async (tx) => {
      // One edit at a time, and none while the start-up job moves this person's numbers. The record is read again under
      // the lock, or the history could name this person for a change somebody else made a moment ago.
      await tx.$queryRaw`SELECT id FROM employees WHERE id = ${id}::uuid FOR UPDATE`;
      const current = await tx.employee.findUniqueOrThrow({ where: { id }, include: { secrets: secretsSelect } });
      const isHidden = isPayHiddenFrom(user, current);
      // By what is sent, not by what differs: otherwise the answer would say whether a guess is right.
      if (isHidden && [...PAY_FIELDS, ...PRIVATE_FIELDS].some((field) => dto[field] !== undefined)) throw new PayHidden();
      const today = await companyToday(tx, companyId);
      const { status = current.status, isActive = current.isActive } = dto;
      const writeToday = leavesWithoutDay(current, { status, isActive, exitDate: exitDate === undefined ? current.exitDate : exitDate });
      const numbers = await this.saveNumbers(tx, companyId, id, dto);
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
        bankAccountName: dto.bankAccountName,
        bankAccountNumber: dto.bankAccountNumber === undefined ? undefined : null,
        bankIfsc: dto.bankIfsc === null ? null : dto.bankIfsc?.toUpperCase?.(),
        upiId: dto.upiId,
        notes: dto.notes,
        isActive: dto.isActive,
        updatedById: user.id,
      },
      include: savedInclude,
      });
      const before = { bankAccountNumber: maskedNumber(current, 'bankAccountNumber'), idProofNumber: maskedNumber(current, 'idProofNumber') };
      const changes = [
        ...changedFields(current, employee, HISTORY_FIELDS),
        ...(Object.keys(numbers) as SecretField[]).map((field) => ({ field, from: before[field], to: numbers[field] })),
      ];
      // By what really changed, because the form sends every field. Before and after: a login can be put on or taken off.
      if (changes.some(({ field }) => OWN_RECORD_FIELDS.has(field))) [current, employee].forEach((record) => rules.assertNotOwn(record));
      const bankChanges = changes.filter(({ field }) => (BANK_FIELDS as readonly string[]).includes(field));
      if (bankChanges.length) assertHrCode(user);
      if (needsBankYes && bankChanges.some(({ to }) => to)) await this.bankYes.assertGiven(tx, companyId, id);
      // The number and the link decide who gets in with the phone app.
      if (isHidden && changes.some(({ field }) => field === 'phone' || field === 'userId')) throw new PayHidden();
      if (rules.isOn && changes.some(({ field }) => field === 'phone' || field === 'userId')) {
        for (const userId of new Set([current.userId, employee.userId])) await assertMayTouchLogin(tx, user, userId);
      }
      // A code of HR, or a sign-in that began with one, must not come back with the login.
      if (current.payHiddenAt && employee.userId && employee.userId !== current.userId) await endCodeSignIns(tx, companyId, id, employee.userId);
      await keepHomeShop(tx, employee, current.shopId, today);
      if (current.userId && current.userId !== employee.userId) await forgetPhones(tx, { companyId, employeeId: id, userId: current.userId });
      if (changes.length) await recordHrChange(tx, user, { action: 'EMPLOYEE_CHANGED', employeeId: id, changes });
      return { employee, changes };
    }).catch(async (error: unknown) => {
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
    return { ...present(user, employee), sameNameAs: await this.sameNameAs(companyId, employee) };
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

  /** The company's departments, for the form's select and the list's filter. */
  async listDepartments(user: RequestUser) {
    const companyId = requireCompanyId(user);
    return this.prisma.department.findMany({
      where: { companyId },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      select: { id: true, name: true, code: true, isActive: true },
    });
  }

  async listShops(user: RequestUser) {
    const companyId = requireCompanyId(user);
    return this.prisma.shop.findMany({ where: { companyId, isActive: true }, orderBy: { shopName: 'asc' }, select: { id: true, shopNumber: true, shopName: true } });
  }

  /** Adds a department; names stay unique per company, and one may be renamed any time. */
  async createDepartment(user: RequestUser, dto: { name: string; code?: string }) {
    const companyId = requireCompanyId(user);
    (await this.hrOffice.rulesFor(user)).assertMayChangePeople();
    const name = dto.name?.trim();
    if (!name) throw new BadRequestException('A department needs a name');
    const existing = await this.prisma.department.findFirst({
      where: { companyId, name: { equals: name, mode: 'insensitive' } },
      select: { id: true },
    });
    if (existing) {
      throwDuplicateRecordConflict(
        `A department named "${name}" already exists.`,
        { recordId: existing.id, recordName: name, entity: 'Department', listPath: '/employees' },
        { userId: user.id, shopId: user.shopId, companyId: user.companyId },
      );
    }
    const department = await this.prisma.department.create({
      data: { companyId, name, code: dto.code?.trim() || null, createdById: user.id },
      select: { id: true, name: true, code: true, isActive: true },
    });
    await this.audit.logTenant(user, {
      action: AuditAction.CREATE,
      entityType: 'EMPLOYEE_DEPARTMENT',
      entityId: department.id,
      newValues: { name: department.name },
    });
    return department;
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
    const shopId = user.shopId;
    if (!shopId) {
      throw new BadRequestException(
        'Set an employee number yourself, or open the page from a plant, so it can be numbered automatically.',
      );
    }
    const isTaken = async (employeeCode: string) =>
      (await tx.employee.findFirst({ where: { companyId, employeeCode }, select: { id: true } })) !== null;
    return this.numbers.nextConfiguredNumber(tx, { shopId, docType: 'EMP', date: new Date(), isTaken });
  }

  private async verifyDepartmentInTenant(companyId: string, departmentId?: string | null) {
    if (departmentId === undefined || departmentId === null) return departmentId ?? null;
    const department = await this.prisma.department.findFirst({
      where: { id: departmentId, companyId },
      select: { id: true, isActive: true },
    });
    if (!department) {
      throw new BadRequestException('The department must belong to your organisation');
    }
    if (!department.isActive) {
      throw new BadRequestException('That department is switched off');
    }
    return department.id;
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
