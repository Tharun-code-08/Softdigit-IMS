import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { HrDocumentsService } from './hr-documents.service';

const DAY_MS = 24 * 3600_000;
const AT_ONCE = 100;

export type CleanedUp = { files: number; failed: number };

/**
 * Deletes the files of deleted documents when their time is over, and those of uploads that broke off. No document goes by
 * itself. What cannot be deleted is tried again the next day.
 */
@Injectable()
export class DocumentCleanupService {
  private readonly logger = new Logger(DocumentCleanupService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly documents: HrDocumentsService,
  ) {}

  /** For every company, as that company; called with system access, which finds them. Two servers at once do no harm. */
  async run(now = new Date()): Promise<CleanedUp> {
    const total: CleanedUp = { files: 0, failed: 0 };
    for (const { companyId } of await this.prisma.hrDocumentFile.groupBy({ by: ['companyId'], where: over(now), orderBy: { companyId: 'asc' } })) {
      try {
        // Not with runJobAsCompany: it refuses the work when the plan has ended or a limit is used up, and these files have to go then too.
        const done = await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, () => this.deleteFiles(companyId, now));
        total.files += done.files;
        total.failed += done.failed;
      } catch (error) {
        total.failed += 1;
        this.logger.error(`The files of company ${companyId} were not deleted: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (total.files || total.failed) this.logger.log(`Documents of employees: deleted ${total.files} files; ${total.failed} failed`);
    return total;
  }

  private async deleteFiles(companyId: string, now: Date): Promise<CleanedUp> {
    const done: CleanedUp = { files: 0, failed: 0 };
    let after: string | undefined;
    for (;;) {
      // On from the last one, not from the start: one that cannot be deleted must not come again and again.
      const old = await this.prisma.hrDocumentFile.findMany({ where: { companyId, ...over(now), ...(after && { id: { gt: after } }) }, orderBy: { id: 'asc' }, take: AT_ONCE });
      if (!old.length) return done;
      after = old.at(-1)!.id;
      for (const file of old) {
        try {
          await this.documents.remove(file);
          done.files += 1;
        } catch (error) {
          done.failed += 1;
          this.logger.warn(`The file ${file.id} of a document was not deleted: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
  }
}

/** Of a deleted document whose time is over, or of no document: the upload broke off more than a day ago, or the employee was deleted. */
const over = (now: Date): Prisma.HrDocumentFileWhereInput => ({ OR: [{ goesAt: { lte: now } }, { documentId: null, createdAt: { lt: new Date(now.getTime() - DAY_MS) } }] });
