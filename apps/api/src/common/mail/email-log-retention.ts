import { Logger } from '@nestjs/common';
import { DocumentEmailStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantContext } from '../tenant/tenant-context';

/** What an email that is no longer being sent can be in: only these rows are ever cleared or deleted. */
const FINISHED_EMAIL: DocumentEmailStatus[] = [
  DocumentEmailStatus.SENT,
  DocumentEmailStatus.DELIVERED,
  DocumentEmailStatus.FAILED,
  DocumentEmailStatus.BOUNCED,
  DocumentEmailStatus.COMPLAINED,
];

export type EmailRetentionResult = { bodiesCleared: number; rowsDeleted: number; systemBodiesCleared: number; systemDeleted: number };

/**
 * The email logs: the text of a business email goes first, then its row; the platform's own mail goes as one.
 * A workspace's mail that the system log holds (kind business: invitations, dunning sent from the platform address)
 * loses its text at the same age as any other business email. Mail still being sent is never touched. These tables
 * belong to the mail code, so the deletes live here and the retention job only calls this. `cutoffs` are the dates
 * before which a row is old enough.
 */
export async function purgeEmailLogs(
  prisma: PrismaService,
  cutoffs: { body: Date; log: Date; system: Date },
  logger: Logger,
): Promise<EmailRetentionResult | null> {
  try {
    return await TenantContext.runWithSystemAccess(async () => {
      const cleared = await prisma.documentEmailOutbox.updateMany({
        where: {
          status: { in: FINISHED_EMAIL },
          createdAt: { lt: cutoffs.body },
          // Document mail (invoices, orders, statements) keeps its text only in the payload's overrides.
          OR: [{ bodyHtml: { not: null } }, { bodyText: { not: null } }, { NOT: { payloadJson: { equals: {} } } }],
        },
        data: { bodyHtml: null, bodyText: null, payloadJson: {} },
      });
      const rows = await prisma.documentEmailOutbox.deleteMany({
        where: { status: { in: FINISHED_EMAIL }, createdAt: { lt: cutoffs.log } },
      });
      const systemCleared = await prisma.systemEmailMessage.updateMany({
        where: { kind: 'business', createdAt: { lt: cutoffs.body }, bodyHtml: { not: null } },
        data: { bodyHtml: null },
      });
      const system = await prisma.systemEmailMessage.deleteMany({ where: { createdAt: { lt: cutoffs.system } } });
      if (cleared.count || rows.count || systemCleared.count || system.count) {
        logger.log(
          `Retention: cleared ${cleared.count + systemCleared.count} email bodies, deleted ${rows.count} email log rows and ${system.count} system emails`,
        );
      }
      return { bodiesCleared: cleared.count, rowsDeleted: rows.count, systemBodiesCleared: systemCleared.count, systemDeleted: system.count };
    });
  } catch (error) {
    logger.warn(`Email retention did not run: ${(error as Error).message}`);
    return null;
  }
}
