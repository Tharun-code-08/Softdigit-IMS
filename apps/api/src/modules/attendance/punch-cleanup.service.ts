import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { runJobAsCompany } from '../../common/tenant/job-tenant';
import { PrismaService } from '../../prisma/prisma.service';
import { keptSince } from './punch-photo';
import { PunchPhotosService } from './punch-photos.service';

const DAY_MS = 24 * 3600_000;
const POINTS_AT_ONCE = 1000;
const PHOTOS_AT_ONCE = 100;

export type CleanedUp = { points: number; photos: number; failed: number };

/**
 * Deletes the photos and map points of check-ins 6 months after they arrived; "at the shop" or "outside" stays with the
 * check-in. Also the files of uploads that broke off. What cannot be deleted is tried again the next day.
 */
@Injectable()
export class PunchCleanupService {
  private readonly logger = new Logger(PunchCleanupService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly photos: PunchPhotosService,
  ) {}

  /** For every company, as that company; called with system access, which finds them. Two servers at once do no harm. */
  async run(now = new Date()): Promise<CleanedUp> {
    const total: CleanedUp = { points: 0, photos: 0, failed: 0 };
    const attempt = async (what: string, companyId: string, work: () => Promise<Partial<CleanedUp>>) => {
      try {
        const done = await runJobAsCompany('hr-punch-cleanup', () => companyId, work, this.logger);
        for (const field of ['points', 'photos', 'failed'] as const) total[field] += done[field] ?? 0;
      } catch (error) {
        total.failed += 1;
        this.logger.error(`The ${what} of company ${companyId} were not deleted: ${error instanceof Error ? error.message : String(error)}`);
      }
    };
    const [withPoints, withPhotos] = await this.companies(now);
    for (const { companyId } of withPoints) await attempt('old map points', companyId, () => this.deletePoints(companyId, now));
    for (const { companyId } of withPhotos) await attempt('old photos', companyId, () => this.deletePhotos(companyId, now));
    if (total.points || total.photos || total.failed) this.logger.log(`Check-ins: deleted ${total.points} map points and ${total.photos} photos; ${total.failed} failed`);
    return total;
  }

  private companies(now: Date) {
    return Promise.all([
      this.prisma.hrPunchPoint.groupBy({ by: ['companyId'], where: { receivedAt: { lt: keptSince(now) } }, orderBy: { companyId: 'asc' } }),
      this.prisma.hrPunchPhoto.groupBy({ by: ['companyId'], where: over(now), orderBy: { companyId: 'asc' } }),
    ]);
  }

  private async deletePoints(companyId: string, now: Date) {
    let points = 0;
    for (;;) {
      const old = await this.prisma.hrPunchPoint.findMany({ where: { companyId, receivedAt: { lt: keptSince(now) } }, select: { punchId: true }, take: POINTS_AT_ONCE });
      if (!old.length) return { points };
      points += (await this.prisma.hrPunchPoint.deleteMany({ where: { companyId, punchId: { in: old.map(({ punchId }) => punchId) } } })).count;
    }
  }

  private async deletePhotos(companyId: string, now: Date) {
    const done = { photos: 0, failed: 0 };
    let after: string | undefined;
    for (;;) {
      // On from the last one, not from the start: one that cannot be deleted must not come again and again.
      const old = await this.prisma.hrPunchPhoto.findMany({ where: { companyId, ...over(now), ...(after && { id: { gt: after } }) }, orderBy: { id: 'asc' }, take: PHOTOS_AT_ONCE });
      if (!old.length) return done;
      after = old.at(-1)!.id;
      for (const photo of old) {
        try {
          await this.photos.remove(photo);
          done.photos += 1;
        } catch (error) {
          done.failed += 1;
          this.logger.warn(`Photo ${photo.id} was not deleted: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
  }
}

/** Older than 6 months, or of an upload that broke off more than a day ago. */
const over = (now: Date): Prisma.HrPunchPhotoWhereInput => ({
  OR: [{ receivedAt: { lt: keptSince(now) } }, { kept: false, createdAt: { lt: new Date(now.getTime() - DAY_MS) } }],
});
