import { randomUUID } from 'crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AccountingBooksStatus, AuditAction, GlAccount, Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import type { RequestUser } from '../../../common/types/request-user';
import { AuditService } from '../../audit/audit.service';
import { assertBooksSetUp, lockBooksConfig } from '../core/books-guards';
import { isRequiredAccountKey } from '../core/required-accounts';
import { type ChartTemplate, flattenChartTemplate } from './templates/chart-template';
import { INDIA_STANDARD_CHART } from './templates/india-standard';
import type { CreateGlAccountDto, UpdateGlAccountDto } from './dto/gl-account.dto';

export const CHART_TEMPLATES: Readonly<Record<string, ChartTemplate>> = {
  [INDIA_STANDARD_CHART.key]: INDIA_STANDARD_CHART,
};

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

@Injectable()
export class ChartOfAccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Insert a template's accounts for a company, parents before children, in one statement. */
  async seedFromTemplate(tx: Prisma.TransactionClient, companyId: string, template: ChartTemplate, userId: string): Promise<number> {
    const flat = flattenChartTemplate(template);
    const idByCode = new Map(flat.map((account) => [account.code, randomUUID()]));
    await tx.glAccount.createMany({
      data: flat.map((account) => ({
        id: idByCode.get(account.code)!,
        companyId,
        code: account.code,
        name: account.name,
        parentId: account.parentCode ? idByCode.get(account.parentCode)! : null,
        rootType: account.rootType,
        accountType: account.type,
        isGroup: account.isGroup,
        templateKey: account.key,
        createdById: userId,
      })),
    });
    return flat.length;
  }

  list(companyId: string) {
    return this.prisma.glAccount.findMany({
      where: { companyId },
      orderBy: { code: 'asc' },
    });
  }

  async create(user: RequestUser, companyId: string, dto: CreateGlAccountDto) {
    return this.prisma.$transaction(async (tx) => {
      await assertBooksSetUp(tx, companyId);
      const code = dto.code.trim();
      const name = dto.name.trim();
      if (!code || !name) throw new BadRequestException('Code and name are required');

      const parent = await tx.glAccount.findFirst({ where: { id: dto.parentId, companyId } });
      if (!parent) throw new NotFoundException('Parent account not found');
      if (!parent.isGroup) throw new BadRequestException('An account can only be added under a group');

      let created: GlAccount;
      try {
        created = await tx.glAccount.create({
          data: {
            companyId,
            code,
            name,
            parentId: parent.id,
            // An account always has its group's root type: an expense group holds expenses.
            rootType: parent.rootType,
            accountType: dto.accountType ?? null,
            isGroup: dto.isGroup ?? false,
            currency: dto.currency ?? null,
            createdById: user.id,
          },
        });
      } catch (error) {
        if (isUniqueViolation(error)) throw new ConflictException(`Account code ${code} is already used`);
        throw error;
      }
      await this.audit.logTenant(
        user,
        { action: AuditAction.CREATE, entityType: 'GL_ACCOUNT', entityId: created.id, newValues: { code, name, parentId: parent.id, isGroup: created.isGroup } },
        tx,
      );
      return created;
    });
  }

  async update(user: RequestUser, companyId: string, id: string, dto: UpdateGlAccountDto) {
    return this.prisma.$transaction(async (tx) => {
      // Serialised with activation, which checks these same accounts.
      await lockBooksConfig(tx, companyId);
      const settings = await assertBooksSetUp(tx, companyId);
      const account = await tx.glAccount.findFirst({ where: { id, companyId } });
      if (!account) throw new NotFoundException('Account not found');
      // A merged account stays closed (8.2c): its balance and set-up live in the account it was merged into.
      if (account.mergedIntoId && (dto.isFrozen === false || dto.isActive === true)) throw new BadRequestException(`${account.name} was merged into another account and stays frozen`);
      if (settings.status === AccountingBooksStatus.ACTIVE && isRequiredAccountKey(account.templateKey)) {
        // Automatic posting resolves these by key: once the books are live they cannot be switched off or retyped.
        if (dto.isActive === false) throw new BadRequestException(`${account.name} is a default account and cannot be deactivated while the books are active`);
        if (dto.accountType !== undefined && dto.accountType !== account.accountType) {
          throw new BadRequestException(`${account.name} is a default account and its type cannot change while the books are active`);
        }
      }

      const data: Prisma.GlAccountUpdateInput = { updatedById: user.id };
      if (dto.name !== undefined) {
        const name = dto.name.trim();
        if (!name) throw new BadRequestException('Name cannot be blank');
        data.name = name;
      }
      if (dto.code !== undefined) {
        const code = dto.code.trim();
        if (!code) throw new BadRequestException('Code cannot be blank');
        data.code = code;
      }
      if (dto.accountType !== undefined) data.accountType = dto.accountType;
      if (dto.isFrozen !== undefined) data.isFrozen = dto.isFrozen;
      if (dto.isActive !== undefined) {
        if (!dto.isActive && account.isGroup) {
          const activeChildren = await tx.glAccount.count({ where: { companyId, parentId: id, isActive: true } });
          if (activeChildren > 0) throw new BadRequestException('Deactivate the accounts in this group first');
        }
        if (!dto.isActive && !account.parentId) throw new BadRequestException('A top-level group cannot be deactivated');
        data.isActive = dto.isActive;
      }

      let updated: GlAccount;
      try {
        updated = await tx.glAccount.update({ where: { id }, data });
      } catch (error) {
        if (isUniqueViolation(error)) throw new ConflictException(`Account code ${dto.code?.trim()} is already used`);
        throw error;
      }
      await this.audit.logTenant(
        user,
        {
          action: AuditAction.UPDATE,
          entityType: 'GL_ACCOUNT',
          entityId: id,
          oldValues: { code: account.code, name: account.name, accountType: account.accountType, isFrozen: account.isFrozen, isActive: account.isActive },
          newValues: { code: updated.code, name: updated.name, accountType: updated.accountType, isFrozen: updated.isFrozen, isActive: updated.isActive },
        },
        tx,
      );
      return updated;
    });
  }
}
