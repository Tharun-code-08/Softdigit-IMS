import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { keyringFromEnv } from '../secret-vault/vault-crypto';
import { saveSecret, SECRET_FIELDS, type SecretField } from './employee-secrets';

/**
 * Moves bank and ID numbers saved before employee_secrets existed out of the plain columns. A migration cannot do it: it
 * has no access to the vault key. Runs at every start and finds nothing once all are moved.
 */
@Injectable()
export class EmployeeSecretsBackfillService implements OnApplicationBootstrap {
  private readonly logger = new Logger(EmployeeSecretsBackfillService.name);

  constructor(private readonly prisma: PrismaService) {}

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test') return;
    // Every company's rows: system access is explicit.
    void TenantContext.runWithSystemAccess(() => this.moveAll()).catch((error: Error) =>
      this.logger.error(`Bank and ID numbers of staff are still stored unencrypted: ${error.message}`),
    );
  }

  async moveAll(): Promise<number> {
    let moved = 0;
    let failed = 0;
    for (const field of Object.keys(SECRET_FIELDS) as SecretField[]) {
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

  /** Locks the person first, like an edit does, so a number cleared or typed meanwhile is never overwritten. */
  private moveOne(id: string, field: SecretField): Promise<boolean> {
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
