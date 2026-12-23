import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, EmployeeStatus, Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { throwDuplicateRecordConflict } from '../../common/errors/duplicate-conflict';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { verifyShopInTenant } from '../../common/utils/shop-access';
import { buildMeta, clampTake } from '../../common/utils/pagination';
import { runSerializableTxWithRetry } from '../../common/utils/serializable-tx';
import { companyToday } from '../../common/utils/tenant-today';
import { DocumentNumberService } from '../stock/document-number.service';
import { CreateEmployeeDto } from './dto/create-employee.dto';
import { UpdateEmployeeDto } from './dto/update-employee.dto';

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
} satisfies Prisma.EmployeeSelect;

@Injectable()
export class EmployeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly numbers: DocumentNumberService,
    private readonly audit: AuditService,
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
    return { data: items, meta };
  }

  async get(user: RequestUser, id: string) {
    const companyId = requireCompanyId(user);
    const item = await this.prisma.employee.findUnique({
      where: { id },
      include: {
        department: { select: { id: true, name: true } },
        shop: { select: { id: true, shopName: true } },
        reportsTo: { select: { id: true, name: true, employeeCode: true } },
        directReports: { select: { id: true, name: true, employeeCode: true } },
        user: { select: { id: true, name: true, email: true } },
      },
    });
    if (!item || item.companyId !== companyId) throw new NotFoundException('Employee not found');
    return item;
  }

  async create(user: RequestUser, dto: CreateEmployeeDto) {
    const companyId = requireCompanyId(user);
    const name = dto.name.trim();
    const manualCode = dto.employeeCode?.trim();
    const joiningDate = this.toDate(dto.joiningDate);
    const exitDate = this.toDate(dto.exitDate);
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

        return tx.employee.create({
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
            idProofNumber: dto.idProofNumber ?? null,
            departmentId: dto.departmentId ?? null,
            designation: dto.designation ?? null,
            employmentType: dto.employmentType ?? 'FULL_TIME',
            joiningDate,
            exitDate,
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
            bankAccountNumber: dto.bankAccountNumber ?? null,
            bankIfsc: dto.bankIfsc?.toUpperCase?.() ?? null,
            upiId: dto.upiId ?? null,
            notes: dto.notes ?? null,
            isActive: dto.isActive ?? true,
            createdById: user.id,
          },
          include: {
            department: { select: { id: true, name: true } },
            shop: { select: { id: true, shopName: true } },
          },
        });
      });
      return { ...created, sameNameAs: await this.sameNameAs(companyId, created) };
    } catch (error) {
      await this.explainTakenValue(error, user, companyId, { employeeCode: attemptedCode, userId });
      throw error;
    }
  }

  async update(user: RequestUser, id: string, dto: UpdateEmployeeDto) {
    const companyId = requireCompanyId(user);
    const existing = await this.get(user, id);
    if (dto.shopId) await verifyShopInTenant(this.prisma, user, dto.shopId);
    await this.verifyDepartmentInTenant(companyId, dto.departmentId);
    const reportsToId = await this.verifyReportsTo(companyId, dto.reportsToId, existing.id);
    const userId = await this.verifyLinkedUser(companyId, dto.userId, existing.id);

    const joiningDate = dto.joiningDate === undefined ? undefined : this.toDate(dto.joiningDate);
    const exitDate = dto.exitDate === undefined ? undefined : this.toDate(dto.exitDate);
    const lastDay = exitDate === undefined ? existing.exitDate : exitDate;
    const wasWorking = existing.isActive && existing.status === 'ACTIVE';
    const isWorking = (dto.isActive ?? existing.isActive) && (dto.status ?? existing.status) === 'ACTIVE';
    if (isWorking && !wasWorking) await this.assertNotLeftYet(companyId, lastDay);
    // Only when a date is sent: a record that was stored the wrong way round must stay editable.
    if (joiningDate !== undefined || exitDate !== undefined) {
      this.assertLeavesAfterJoining(joiningDate === undefined ? existing.joiningDate : joiningDate, lastDay);
    }

    const employeeCode = this.changedCode(dto.employeeCode, existing.employeeCode);
    if (employeeCode) await this.assertCodeFree(companyId, employeeCode, user, id);

    const employee = await this.prisma.employee.update({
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
        idProofNumber: dto.idProofNumber,
        departmentId: dto.departmentId,
        designation: dto.designation,
        employmentType: dto.employmentType,
        joiningDate,
        exitDate,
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
        bankAccountNumber: dto.bankAccountNumber,
        bankIfsc: dto.bankIfsc === null ? null : dto.bankIfsc?.toUpperCase?.(),
        upiId: dto.upiId,
        notes: dto.notes,
        isActive: dto.isActive,
        updatedById: user.id,
      },
      include: {
        department: { select: { id: true, name: true } },
        shop: { select: { id: true, shopName: true } },
      },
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
    return { ...employee, sameNameAs: await this.sameNameAs(companyId, employee) };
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

  /** Adds a department; names stay unique per company, and one may be renamed any time. */
  async createDepartment(user: RequestUser, dto: { name: string; code?: string }) {
    const companyId = requireCompanyId(user);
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

  /** Someone who works again needs their old last day cleared, or payroll leaves them out from that day on. */
  private async assertNotLeftYet(companyId: string, exitDate: Date | null) {
    if (!exitDate || exitDate >= (await companyToday(this.prisma, companyId))) return;
    throw new ConflictException({
      message: 'The last working day is in the past. Clear it or choose a later one.',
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
