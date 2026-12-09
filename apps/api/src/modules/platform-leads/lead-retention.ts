import { Logger } from '@nestjs/common';
import type { PrismaService } from '../../prisma/prisma.service';

/** Leads that were not won are deleted after this many months (stated in the Privacy page). */
export const LEAD_RETENTION_MONTHS = 24;

/** Deletes leads (and their notes) that were never won and are older than the retention period. Run with system access. */
export async function purgeExpiredLeads(prisma: Pick<PrismaService, 'salesLead'>, now = new Date()): Promise<{ deleted: number }> {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - LEAD_RETENTION_MONTHS);
  const { count } = await prisma.salesLead.deleteMany({ where: { status: { not: 'won' }, createdAt: { lt: cutoff } } });
  if (count > 0) new Logger('LeadRetention').log(`Deleted ${count} lead(s) older than ${LEAD_RETENTION_MONTHS} months`);
  return { deleted: count };
}
