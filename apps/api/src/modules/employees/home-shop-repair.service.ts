import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { companyToday } from '../../common/utils/tenant-today';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { keepHomeShop } from './home-shop';

/**
 * Writes the home shop lines an older server left out. After a deploy that was rolled back it runs on the new tables,
 * and moves and adds people without a line. Nobody knows the day of such a move any more: it holds from today on. Runs
 * at every start and finds nothing once all lines are there.
 */
@Injectable()
export class HomeShopRepairService implements OnApplicationBootstrap {
  private readonly logger = new Logger(HomeShopRepairService.name);

  constructor(private readonly prisma: PrismaService) {}

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test') return;
    // Every company's rows: system access is explicit.
    void TenantContext.runWithSystemAccess(() => this.repairAll()).catch((error: Error) =>
      this.logger.error(`The home shops of the roster were not compared with the employees: ${error.message}`),
    );
  }

  async repairAll(): Promise<void> {
    const people = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT e.id FROM employees e
      LEFT JOIN LATERAL (SELECT h.id, h.shop_id FROM hr_home_shops h WHERE h.employee_id = e.id ORDER BY h.valid_from DESC NULLS LAST LIMIT 1) newest ON true
      WHERE newest.id IS NULL OR newest.shop_id IS DISTINCT FROM e.shop_id`;
    let failed = 0;
    for (const { id } of people) {
      try {
        await this.repairOne(id);
      } catch (error) {
        // One person must not keep the others waiting. They are tried again at the next start.
        failed += 1;
        this.logger.error(`Could not write the home shop of employee ${id}: ${(error as Error).message}`);
      }
    }
    if (people.length) this.logger.log(`Wrote the home shop of ${people.length - failed} employee(s); ${failed} failed`);
  }

  /** Locks the person first, like an edit does: a move saved meanwhile has its line already. */
  private repairOne(id: string): Promise<void> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM employees WHERE id = ${id}::uuid FOR UPDATE`;
      const employee = await tx.employee.findUnique({ where: { id }, select: { id: true, companyId: true, shopId: true } });
      if (employee) await keepHomeShop(tx, employee, employee.shopId, await companyToday(tx, employee.companyId));
    });
  }
}
