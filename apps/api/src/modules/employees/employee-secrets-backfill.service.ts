import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { HrOffice } from '../../common/auth/hr-office.service';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { keyringFromEnv } from '../secret-vault/vault-crypto';
import { isPan, openEmployeeSecret, PLAIN_FIELDS, saveSecret, SECRET_FIELDS, type PlainField } from './employee-secrets';

const HOUR_MS = 3_600_000;

/**
 * Moves bank and ID numbers saved before employee_secrets existed out of the plain columns at every start, and every hour
 * a PAN that was saved as another ID into its own field. A migration cannot do it: it has no access to the vault key.
 */
@Injectable()
export class EmployeeSecretsBackfillService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(EmployeeSecretsBackfillService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly hrOffice: HrOffice,
  ) {}

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test') return;
    // Every company's rows: system access is explicit.
    void TenantContext.runWithSystemAccess(() => this.moveAll())
      .catch((error: Error) => this.logger.error(`Bank and ID numbers of staff are still stored unencrypted: ${error.message}`));
    // Not at the start: a release that fails its first check goes back to a server that may not know the new field. And so
    // it also happens soon after hr-people is switched on.
    this.timer = setInterval(() => {
      void TenantContext.runWithSystemAccess(() => this.movePans())
        .catch((error: Error) => this.logger.error(`PANs of staff are still stored as another ID: ${error.message}`));
    }, HOUR_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async moveAll(): Promise<number> {
    let moved = 0;
    let failed = 0;
    for (const field of PLAIN_FIELDS) {
      let after: string | undefined;
      for (;;) {
        const rows = await this.prisma.employee.findMany({
          where: { [field]: { not: null }, ...(after ? { id: { gt: after } } : {}) },
          select: { id: true },
          orderBy: { id: 'asc' },
          take: 100,
        });
        if (!rows.length) break;
        after = rows.at(-1)!.id;
        keyringFromEnv(); // Without a key nothing is moved, and the message says why.
        for (const { id } of rows) {
          try {
            if (await this.moveOne(id, field)) moved += 1;
          } catch (error) {
            // One row must not keep the others unencrypted. It is tried again at the next start.
            failed += 1;
            this.logger.error(`Could not encrypt ${field} of employee ${id}: ${(error as Error).message}`);
          }
        }
      }
    }
    if (moved || failed) this.logger.log(`Encrypted ${moved} bank and ID number(s) of staff; ${failed} could not be encrypted`);
    return moved;
  }

  /**
   * Only at companies with the newer parts of HR: a server from before them cannot read somebody with a PAN, so none may
   * appear by itself anywhere else. Somebody who has a PAN already keeps both, and HR decides.
   */
  async movePans(): Promise<number> {
    const savedAsPan = { OR: ['PAN', 'PAN card'].map((type) => ({ idProofType: { equals: type, mode: 'insensitive' as const } })), secrets: { none: { kind: 'PAN' as const } } };
    const people = await this.prisma.employeeSecret.findMany({ where: { kind: 'ID_PROOF', employee: savedAsPan }, select: { employeeId: true, companyId: true }, orderBy: { id: 'asc' } });
    const isOn = new Map<string, boolean>();
    let moved = 0;
    for (const { employeeId, companyId } of people) {
      if (!isOn.has(companyId)) isOn.set(companyId, await this.hrOffice.hasPeoplePartsIn(companyId));
      if (!isOn.get(companyId)) continue;
      try {
        if (await this.movePan(employeeId, savedAsPan)) moved += 1;
      } catch (error) {
        this.logger.error(`Could not move the PAN of employee ${employeeId}: ${(error as Error).message}`);
      }
    }
    if (moved) this.logger.log(`Moved ${moved} PAN(s) of staff into their own field`);
    return moved;
  }

  /** Sealed again, because the seal is bound to the kind of number. */
  private movePan(id: string, savedAsPan: Prisma.EmployeeWhereInput): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM employees WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.employeeSecret.findFirst({ where: { employeeId: id, kind: 'ID_PROOF', employee: savedAsPan } });
      const number = row && openEmployeeSecret(row);
      if (!row || !number || !isPan(number)) return false;
      const owner = { companyId: row.companyId, employeeId: id };
      await saveSecret(tx, owner, 'PAN', number.toUpperCase());
      await saveSecret(tx, owner, 'ID_PROOF', null);
      await tx.employee.update({ where: { id }, data: { idProofType: null, recordVersion: { increment: 1 } }, select: { id: true } });
      return true;
    });
  }

  /** Locks the person first, like an edit does, so a number cleared or typed meanwhile is never overwritten. */
  private moveOne(id: string, field: PlainField): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM employees WHERE id = ${id}::uuid FOR UPDATE`;
      const row = await tx.employee.findUnique({ where: { id }, select: { companyId: true, bankAccountNumber: true, idProofNumber: true } });
      const value = row?.[field];
      if (!row || value === null || value === undefined) return false;
      await saveSecret(tx, { companyId: row.companyId, employeeId: id }, SECRET_FIELDS[field], value.trim() || null);
      await tx.employee.update({ where: { id }, data: { [field]: null } });
      return true;
    });
  }
}
