import type { Prisma } from '@prisma/client';
import type { RuleLine } from './company-rules';

/** What ruleOn needs: every line of the company, also those that start later. */
export const loadCompanyRules = (db: Pick<Prisma.TransactionClient, 'hrCompanyRule'>, companyId: string): Promise<RuleLine[]> =>
  db.hrCompanyRule.findMany({ where: { companyId }, select: { key: true, value: true, validFrom: true } });
