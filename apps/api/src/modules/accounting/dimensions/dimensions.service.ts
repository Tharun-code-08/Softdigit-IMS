import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { MAX_DIMENSIONS } from '../ledger/ledger-posting.service';

/** At most this many values per dimension: enough for projects or departments, small enough for a pick list. */
export const MAX_VALUES_PER_DIMENSION = 1000;

const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

export type CreateDimensionInput = { name: string; requiredOnPnl?: boolean };
export type UpdateDimensionInput = { name?: string; requiredOnPnl?: boolean; isActive?: boolean };
export type CreateValueInput = { code: string; name: string };
export type UpdateValueInput = { code?: string; name?: string; isActive?: boolean };

/**
 * Accounting dimensions and their values (accounting roadmap 2, slice 10.1a). A company has at most five. Anything
 * used, on the ledger or on a journal or recurring journal line, cannot be deleted: it can be made inactive instead,
 * which keeps it on what is posted and takes it off the pick lists.
 */
@Injectable()
export class DimensionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** The company's dimensions in their order, each with its values by code. */
  list(companyId: string) {
    return this.prisma.accountingDimension.findMany({
      where: { companyId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      include: { values: { orderBy: { code: 'asc' } } },
    });
  }

  async createDimension(user: RequestUser, companyId: string, input: CreateDimensionInput) {
    const name = clean(input.name, 'Name');
    return this.write(`Another dimension is already called ${name}`, async (tx) => {
      // One company's dimensions are added one at a time, so two at once cannot pass the limit.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`dimensions:${companyId}`}, 0))`;
      const count = await tx.accountingDimension.count({ where: { companyId } });
      if (count >= MAX_DIMENSIONS) throw new BadRequestException(`A company can have at most ${MAX_DIMENSIONS} dimensions. Make one inactive and reuse it, or delete one not used yet`);
      const created = await tx.accountingDimension.create({
        data: { companyId, name, requiredOnPnl: input.requiredOnPnl ?? false, sortOrder: count, createdById: user.id },
        include: { values: true },
      });
      await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'ACCOUNTING_DIMENSION', entityId: created.id, newValues: { name, requiredOnPnl: created.requiredOnPnl } }, tx);
      return created;
    });
  }

  async updateDimension(user: RequestUser, companyId: string, id: string, input: UpdateDimensionInput) {
    const name = input.name === undefined ? undefined : clean(input.name, 'Name');
    return this.write(`Another dimension is already called ${name}`, async (tx) => {
      const current = await tx.accountingDimension.findFirst({ where: { id, companyId } });
      if (!current) throw new NotFoundException('Dimension not found');
      const updated = await tx.accountingDimension.update({
        where: { id },
        data: { name, requiredOnPnl: input.requiredOnPnl, isActive: input.isActive, updatedById: user.id },
        include: { values: { orderBy: { code: 'asc' } } },
      });
      await this.audit.logTenant(
        user,
        {
          action: AuditAction.UPDATE,
          entityType: 'ACCOUNTING_DIMENSION',
          entityId: id,
          oldValues: { name: current.name, requiredOnPnl: current.requiredOnPnl, isActive: current.isActive },
          newValues: { name: updated.name, requiredOnPnl: updated.requiredOnPnl, isActive: updated.isActive },
        },
        tx,
      );
      return updated;
    });
  }

  /** Deletes a dimension and its values, only while none of them is used anywhere. */
  async deleteDimension(user: RequestUser, companyId: string, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.accountingDimension.findFirst({ where: { id, companyId }, include: { values: { select: { code: true } } } });
      if (!current) throw new NotFoundException('Dimension not found');
      if (await this.dimensionUsed(tx, companyId, id)) {
        throw new ConflictException({ code: 'DIMENSION_IN_USE', message: `${current.name} is used on journal lines, documents, budgets or the ledger, so it cannot be deleted. Make it inactive instead` });
      }
      await tx.accountingDimension.delete({ where: { id } });
      await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'ACCOUNTING_DIMENSION', entityId: id, oldValues: { name: current.name, values: current.values.map((v) => v.code) } }, tx);
      return { id, deleted: true };
    });
  }

  async createValue(user: RequestUser, companyId: string, dimensionId: string, input: CreateValueInput) {
    const code = clean(input.code, 'Code');
    const name = clean(input.name, 'Name');
    return this.write(`Code ${code} is already used in this dimension`, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`dimension-values:${dimensionId}`}, 0))`;
      const dimension = await tx.accountingDimension.findFirst({ where: { id: dimensionId, companyId }, select: { id: true, name: true } });
      if (!dimension) throw new NotFoundException('Dimension not found');
      if ((await tx.accountingDimensionValue.count({ where: { dimensionId } })) >= MAX_VALUES_PER_DIMENSION) {
        throw new BadRequestException(`${dimension.name} already has ${MAX_VALUES_PER_DIMENSION} values, the most a dimension can have`);
      }
      const created = await tx.accountingDimensionValue.create({ data: { companyId, dimensionId, code, name, createdById: user.id } });
      await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'ACCOUNTING_DIMENSION_VALUE', entityId: created.id, newValues: { dimension: dimension.name, code, name } }, tx);
      return created;
    });
  }

  async updateValue(user: RequestUser, companyId: string, id: string, input: UpdateValueInput) {
    const code = input.code === undefined ? undefined : clean(input.code, 'Code');
    const name = input.name === undefined ? undefined : clean(input.name, 'Name');
    return this.write(`Code ${code} is already used in this dimension`, async (tx) => {
      const current = await tx.accountingDimensionValue.findFirst({ where: { id, companyId } });
      if (!current) throw new NotFoundException('Dimension value not found');
      const updated = await tx.accountingDimensionValue.update({ where: { id }, data: { code, name, isActive: input.isActive, updatedById: user.id } });
      await this.audit.logTenant(
        user,
        {
          action: AuditAction.UPDATE,
          entityType: 'ACCOUNTING_DIMENSION_VALUE',
          entityId: id,
          oldValues: { code: current.code, name: current.name, isActive: current.isActive },
          newValues: { code: updated.code, name: updated.name, isActive: updated.isActive },
        },
        tx,
      );
      return updated;
    });
  }

  async deleteValue(user: RequestUser, companyId: string, id: string) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.accountingDimensionValue.findFirst({ where: { id, companyId } });
      if (!current) throw new NotFoundException('Dimension value not found');
      if (await this.valueUsed(tx, companyId, current.dimensionId, id)) {
        throw new ConflictException({ code: 'DIMENSION_VALUE_IN_USE', message: `${current.name} is used on journal lines, documents, budgets or the ledger, so it cannot be deleted. Make it inactive instead` });
      }
      await tx.accountingDimensionValue.delete({ where: { id } });
      await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'ACCOUNTING_DIMENSION_VALUE', entityId: id, oldValues: { code: current.code, name: current.name } }, tx);
      return { id, deleted: true };
    });
  }

  private async dimensionUsed(tx: Prisma.TransactionClient, companyId: string, dimensionId: string): Promise<boolean> {
    const [row] = await tx.$queryRaw<{ used: boolean }[]>(Prisma.sql`
      SELECT EXISTS (SELECT 1 FROM gl_entry_dimensions WHERE company_id = ${companyId}::uuid AND dimension_id = ${dimensionId}::uuid)
          OR EXISTS (SELECT 1 FROM budgets WHERE company_id = ${companyId}::uuid AND dimension_id = ${dimensionId}::uuid)
          OR ${taggedAnywhere(companyId, Prisma.sql`dimensions ? ${dimensionId}`)} AS used`);
    return row.used;
  }

  private async valueUsed(tx: Prisma.TransactionClient, companyId: string, dimensionId: string, valueId: string): Promise<boolean> {
    const tag = JSON.stringify({ [dimensionId]: valueId });
    const [row] = await tx.$queryRaw<{ used: boolean }[]>(Prisma.sql`
      SELECT EXISTS (SELECT 1 FROM gl_entry_dimensions WHERE company_id = ${companyId}::uuid AND value_id = ${valueId}::uuid)
          OR EXISTS (SELECT 1 FROM budgets WHERE company_id = ${companyId}::uuid AND dimension_value_id = ${valueId}::uuid)
          OR ${taggedAnywhere(companyId, Prisma.sql`dimensions @> ${tag}::jsonb`)} AS used`);
    return row.used;
  }

  /** Runs a write in a transaction, turning a unique-name clash into a readable conflict. */
  private async write<T>(clash: string, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(work);
    } catch (error) {
      if (isUnique(error)) throw new ConflictException(clash);
      throw error;
    }
  }
}

function clean(value: string, label: string): string {
  const trimmed = value.trim().replace(/\s+/g, ' ');
  if (!trimmed) throw new BadRequestException(`${label} cannot be blank`);
  return trimmed;
}

/**
 * Whether any journal line, recurring journal line or document (10.1b: invoices, credit notes, supplier bills and their
 * lines, deferred schedules) of the company names it, posted or not: a document saved while the books are not active
 * posts nothing, but keeps its values.
 */
function taggedAnywhere(companyId: string, has: Prisma.Sql): Prisma.Sql {
  const shops = Prisma.sql`SELECT id FROM shops WHERE company_id = ${companyId}::uuid`;
  return Prisma.sql`(
    EXISTS (SELECT 1 FROM journal_entry_items WHERE company_id = ${companyId}::uuid AND ${has})
    OR EXISTS (SELECT 1 FROM recurring_journal_lines WHERE company_id = ${companyId}::uuid AND ${has})
    OR EXISTS (SELECT 1 FROM deferred_schedules WHERE company_id = ${companyId}::uuid AND ${has})
    OR EXISTS (SELECT 1 FROM invoice_header WHERE shop_id IN (${shops}) AND ${has})
    OR EXISTS (SELECT 1 FROM credit_notes WHERE shop_id IN (${shops}) AND ${has})
    OR EXISTS (SELECT 1 FROM supplier_bill_header WHERE shop_id IN (${shops}) AND ${has})
    OR EXISTS (SELECT 1 FROM supplier_bill_items WHERE bill_header_id IN (SELECT id FROM supplier_bill_header WHERE shop_id IN (${shops})) AND ${has})
  )`;
}
