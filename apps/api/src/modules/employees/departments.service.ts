import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import { HrOffice } from '../../common/auth/hr-office.service';
import { throwDuplicateRecordConflict } from '../../common/errors/duplicate-conflict';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { assertUnchanged } from '../hr-setup/changed-meanwhile';
import { about, BEHIND_AN_IMPORT, lockHrSetup } from '../hr-setup/hr-setup-changes';
import { workingDays } from '../hr-setup/roster.loader';
import type { ChangeDepartmentDto } from './dto/change-department.dto';
import type { CreateDepartmentDto } from './dto/create-department.dto';
import { changedFields, recordHrChange } from './hr-history';

type Raw = Pick<Prisma.TransactionClient, '$queryRaw'>;
const SHOWN = { id: true, name: true, code: true, isActive: true, version: true } satisfies Prisma.DepartmentSelect;
type Row = Prisma.DepartmentGetPayload<{ select: typeof SHOWN }>;
/** `people` work here today and have the department. */
export type Department = Row & { people: number };

/** What people change of a department, as the history shows it. */
const inHistory = ({ name, code, isActive }: Pick<Row, 'name' | 'code' | 'isActive'>) => ({ name, code, archived: !isActive });
const FIELDS = ['name', 'code', 'archived'] as const;

/** The departments of a company. None is deleted: people who left keep theirs, and its name stays taken in the archive. */
@Injectable()
export class DepartmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
  ) {}

  /** For the page of the departments, the form's select and the list's filter; archived ones last. */
  async list(user: RequestUser): Promise<Department[]> {
    const companyId = requireCompanyId(user);
    const today = await companyToday(this.prisma, companyId);
    const [departments, people] = await Promise.all([
      this.prisma.department.findMany({ where: { companyId }, orderBy: [{ isActive: 'desc' }, { name: 'asc' }], select: SHOWN }),
      peopleByDepartment(this.prisma, companyId, today),
    ]);
    return departments.map((department) => ({ ...department, people: people.get(department.id) ?? 0 }));
  }

  async add(user: RequestUser, dto: CreateDepartmentDto): Promise<Department> {
    const companyId = requireCompanyId(user);
    (await this.hrOffice.rulesFor(user)).assertMayChangePeople();
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('A department needs a name');
    const department = await this.prisma.$transaction(async (tx) => {
      await lockHrSetup(tx, companyId, 'departments');
      const existing = await withName(tx, companyId, name);
      if (existing) {
        throwDuplicateRecordConflict(
          `A department named "${name}" already exists.`,
          { recordId: existing.id, recordName: name, entity: 'Department', listPath: '/employees', isArchived: !existing.isActive },
          { userId: user.id, shopId: user.shopId, companyId: user.companyId },
        );
      }
      const added = await tx.department.create({ data: { companyId, name, code: dto.code?.trim() || null, createdById: user.id }, select: SHOWN });
      await recordHrChange(tx, user, { action: 'DEPARTMENT_ADDED', changes: [about('department', name), ...changedFields(inHistory({ ...added, code: null }), inHistory(added), FIELDS)] });
      return added;
    }, BEHIND_AN_IMPORT);
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'EMPLOYEE_DEPARTMENT', entityId: department.id, newValues: { name } });
    return { ...department, people: 0 };
  }

  async change(user: RequestUser, id: string, dto: ChangeDepartmentDto): Promise<Department> {
    const companyId = requireCompanyId(user);
    (await this.hrOffice.rulesFor(user)).assertMayChangePeople();
    const { department, changes } = await this.prisma.$transaction(async (tx) => {
      await lockHrSetup(tx, companyId, 'departments');
      // Also against somebody who gets the department at this moment: see assertDepartmentOpen.
      await tx.$queryRaw`SELECT id FROM departments WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
      const before = await tx.department.findFirst({ where: { id, companyId }, select: { ...SHOWN, updatedById: true, updatedAt: true } });
      if (!before) throw new NotFoundException('Department not found.');
      await assertUnchanged(tx, dto.version, { version: before.version, changedById: before.updatedById, changedAt: before.updatedAt });

      const { name = before.name, code = before.code, archived = !before.isActive } = dto;
      const after = { name, code: code || null, isActive: !archived };
      const changes = changedFields(inHistory(before), inHistory(after), FIELDS);
      if (name !== before.name) await this.assertNameFree(tx, companyId, name, id);
      if (archived && before.isActive) await this.assertNobodyHas(tx, companyId, id);
      if (!changes.length) return { department: before, changes };
      const department = await tx.department.update({ where: { id }, data: { ...after, version: { increment: 1 }, updatedById: user.id }, select: SHOWN });
      await recordHrChange(tx, user, { action: 'DEPARTMENT_CHANGED', changes: [about('department', name), ...changes] });
      return { department, changes };
    }, BEHIND_AN_IMPORT);
    if (changes.length) await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'EMPLOYEE_DEPARTMENT', entityId: id, newValues: { name: department.name, changes } });
    const today = await companyToday(this.prisma, companyId);
    const { version, isActive, name, code } = department;
    return { id, name, code, isActive, version, people: (await peopleByDepartment(this.prisma, companyId, today)).get(id) ?? 0 };
  }

  private async assertNameFree(tx: Raw, companyId: string, name: string, exceptId: string) {
    const other = await withName(tx, companyId, name, exceptId);
    if (!other) return;
    const where = other.isActive ? '' : ' in the archive';
    throw new ConflictException({ message: `There is already a department called "${other.name}"${where}.`, code: 'NAME_TAKEN', details: { field: 'name' } });
  }

  /** Also not by a change of their job that is still to come. */
  private async assertNobodyHas(tx: Prisma.TransactionClient, companyId: string, id: string) {
    const today = await companyToday(tx, companyId);
    const [{ people }] = await tx.$queryRaw<{ people: number }[]>`
      SELECT count(*)::int AS people FROM employees e ${workingDays(today, null)}
      WHERE e.company_id = ${companyId}::uuid AND (
        e.department_id = ${id}::uuid
        OR EXISTS (SELECT 1 FROM hr_job_lines l WHERE l.employee_id = e.id AND l.department_id = ${id}::uuid AND l.valid_from BETWEEN works.first AND works.last)
      )`;
    if (!people) return;
    const message = `${people === 1 ? '1 person has' : `${people} people have`} this department today or later. Give them another department first.`;
    throw new ConflictException({ message, code: 'DEPARTMENT_IN_USE', details: { field: 'archived', people } });
  }
}

/**
 * For somebody who gets a department, in the transaction that saves them. The department then cannot go into the archive
 * before that transaction ends. `inArchive`: what to do about one that is there already.
 */
export async function assertDepartmentOpen(tx: Raw, companyId: string, id: string | null | undefined, inArchive = 'That department is in the archive. Choose another one.'): Promise<void> {
  if (!id) return;
  const [department] = await tx.$queryRaw<{ isActive: boolean }[]>`
    SELECT is_active AS "isActive" FROM departments WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid FOR SHARE`;
  if (!department) throw new BadRequestException({ message: 'The department must belong to your organisation', code: 'DEPARTMENT_NOT_FOUND', details: { field: 'departmentId' } });
  if (!department.isActive) {
    throw new BadRequestException({ message: inArchive, code: 'DEPARTMENT_ARCHIVED', details: { field: 'departmentId' } });
  }
}

/** How many people each department has who work here on a day. */
async function peopleByDepartment(db: Raw, companyId: string, day: Date): Promise<Map<string, number>> {
  const rows = await db.$queryRaw<{ id: string; people: number }[]>`
    SELECT e.department_id AS id, count(*)::int AS people FROM employees e ${workingDays(day, day)}
    WHERE e.company_id = ${companyId}::uuid AND e.department_id IS NOT NULL GROUP BY e.department_id`;
  return new Map(rows.map(({ id, people }) => [id, people]));
}

/** The department with this name, also an archived one. Not Prisma's insensitive mode, where _ and % stand for other letters. */
async function withName(tx: Raw, companyId: string, name: string, exceptId: string | null = null) {
  const [other] = await tx.$queryRaw<{ id: string; name: string; isActive: boolean }[]>`
    SELECT id, name, is_active AS "isActive" FROM departments
    WHERE company_id = ${companyId}::uuid AND lower(name) = lower(${name}) AND id IS DISTINCT FROM ${exceptId}::uuid LIMIT 1`;
  return other;
}
