import type { FeatureFlagsService } from '../../src/common/workflow-engine/ops/feature-flags.service';
import { parseDay } from '../../src/modules/payroll/pay-lines';
import type { PrismaService } from '../../src/prisma/prisma.service';

/** The parts of HR that the new payroll stands on, and the new payroll. */
export const PAY_SWITCHES = ['hr-office', 'hr-people', 'hr-payroll'] as const;

/**
 * Enters everything that a company needs before it can start the new payroll from October 2026 on, with its switches on.
 * Answers two of its pay parts: basic pay, and a PF deduction that people type.
 */
export async function payReady(prisma: PrismaService, flags: Pick<FeatureFlagsService, 'setEnabled'>, { companyId, shopId, userId }: { companyId: string; shopId: string; userId: string }) {
  for (const feature of PAY_SWITCHES) await flags.setEnabled(companyId, feature, true);
  const [from, now] = [parseDay('2026-10-01'), new Date()];
  const place = await prisma.hrLocalBody.create({ data: { companyId, name: 'Chennai', kind: 'CHENNAI' } });
  await prisma.hrLocalBodyRate.create({
    data: { companyId, localBodyId: place.id, validFrom: from, amounts: [0, 180, 425, 930, 1025, 1250], document: 'Notice', documentDate: from, confirmedById: userId, confirmedAt: now },
  });
  await prisma.hrShopRules.create({ data: { companyId, shopId, state: 'TN', localBodyId: place.id } });
  await prisma.hrCompanyRule.create({ data: { companyId, key: 'DAYS_FROM', value: 'TYPED', validFrom: from, reason: 'Typed by HR', setById: userId } });
  const registered = { pfRegistered: true, pfCode: 'TNMAS0012345000', pfSince: from, esiRegistered: true, esiCode: '51000123450000999', esiSince: from };
  await prisma.hrPayroll.create({ data: { companyId, defaultShopId: shopId, ...registered, version: 1, changedById: userId, changedAt: now } });
  return {
    basic: await prisma.salaryComponent.create({ data: { companyId, code: 'BASIC', name: 'Basic pay', kind: 'BASIC', wageGroup: 'FULL' } }),
    pf: await prisma.salaryComponent.create({ data: { companyId, code: 'PF', name: 'PF', type: 'DEDUCTION', kind: 'OLD_STATUTORY' } }),
  };
}
