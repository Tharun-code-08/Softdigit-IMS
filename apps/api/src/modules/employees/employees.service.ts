import {
  BadRequestException,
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
import { DocumentNumberService } from '../stock/document-number.service';
import { CreateEmployeeDto } from './dto/create-employee.dto';
import { UpdateEmployeeDto } from './dto/update-employee.dto';

type EmployeeDuplicateRow = {
  id: string;
  name: string;
  employeeCode: string;
  isActive: boolean;
};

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
      orderBy: { id: 'asc' },
      select: listSelect,
    });
    const { items, meta } = buildMeta(rows, take);
    return { data: items, meta };
  }

  async get(user: RequestUser, id: string) {    const companyId = requireCompanyId(user);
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
    if (dto.shopId) await verifyShopInTenant(this.prisma, user, dto.shopId);
    await this.verifyDepartmentInTenant(companyId, dto.departmentId ?? undefined);
    const reportsToId = await this.verifyReportsTo(companyId, dto.reportsToId ?? undefined);
    const userId = await this.verifyLinkedUser(companyId, dto.userId ?? undefined, null);

    await this.assertNoDuplicate(companyId, name, manualCode, user);

    let attemptedCode = manualCode ?? '';
    try {
      return await runSerializableTxWithRetry(this.prisma, async (tx) => {
        const employeeCode =
          attemptedCode ||
          (await this.nextEmployeeCode(tx, user));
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
            joiningDate: this.toDate(dto.joiningDate),
            exitDate: this.toDate(dto.exitDate),
            status: dto.status ?? 'ACTIVE',
            reportsToId,
            shopId: dto.shopId ?? null,
            userId,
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
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002' &&
        attemptedCode
      ) {
        const existing = await this.prisma.employee.findFirst({
          where: { companyId, employeeCode: attemptedCode },
          select: { id: true, name: true, employeeCode: true, isActive: true },
        });
        if (existing) this.throwEmployeeDuplicate(user, existing);
      }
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

    if ((dto.name !== undefined && dto.name.trim() !== existing.name) || (dto.employeeCode !== undefined ? dto.employeeCode?.trim() !== existing.employeeCode : false)) {
      await this.assertNoDuplicate(companyId, dto.name?.trim() ?? existing.name, dto.employeeCode?.trim() ?? existing.employeeCode, user);
    }

    const employee = await this.prisma.employee.update({
      where: { id },
      data: {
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
        joiningDate: dto.joiningDate === undefined ? undefined : this.toDate(dto.joiningDate),
        exitDate: dto.exitDate === undefined ? undefined : this.toDate(dto.exitDate),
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
    return employee;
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

  /** One employee per name or code, per company (an archived one still blocks its code). */
  private async assertNoDuplicate(
    companyId: string,
    name: string,
    employeeCode: string | undefined,
    user: RequestUser,
  ) {
    const existingByName = await this.prisma.employee.findFirst({
      where: { companyId, name: { equals: name, mode: 'insensitive' } },
      select: { id: true, name: true, employeeCode: true, isActive: true },
    });
    if (existingByName) this.throwEmployeeDuplicate(user, existingByName);

    if (employeeCode) {
      const existingByCode = await this.prisma.employee.findFirst({
        where: { companyId, employeeCode },
        select: { id: true, name: true, employeeCode: true, isActive: true },
      });
      if (existingByCode) this.throwEmployeeDuplicate(user, existingByCode);
    }
  }

  /** The next EMP number: counts per organisation, so two locations never clash. */
  private async nextEmployeeCode(tx: Prisma.TransactionClient, user: RequestUser) {
    const shopId = user.shopId;
    if (!shopId) {
      throw new BadRequestException(
        'Set an employee number yourself, or open the page from a plant, so it can be numbered automatically.',
      );
    }
    return this.numbers.nextConfiguredNumber(tx, { shopId, docType: 'EMP', date: new Date() });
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

  /** Undefined stays undefined: on an update, a manager that was not sent must be left alone. */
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

  /** Undefined stays undefined: on an update, a login that was not sent must stay linked. */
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
