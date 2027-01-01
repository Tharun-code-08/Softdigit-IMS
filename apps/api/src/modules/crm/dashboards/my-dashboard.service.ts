import { BadRequestException, Injectable } from '@nestjs/common';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { PrismaService } from '../../../prisma/prisma.service';
import { REPORT_KEYS } from '../reports/report-keys';

/** The boxes that are no report: the leads by status, and the targets with who stands where. */
export const OWN_BOXES = ['statuses', 'team'] as const;
const SAVED = /^saved:[0-9a-f-]{36}$/;
const known = (box: string) => (OWN_BOXES as readonly string[]).includes(box) || (REPORT_KEYS as readonly string[]).includes(box) || SAVED.test(box);

/**
 * Which boxes one person wants on their CRM dashboard, and in which order (#1173). Only names are kept here: every box
 * is read with the rights its reader has at that moment, so a layout never shows anything.
 */
@Injectable()
export class MyDashboardService {
  constructor(private readonly prisma: PrismaService) {}

  /** Null: the company's own dashboard. A box of a report that is gone is left out. */
  async get(user: RequestUser): Promise<{ boxes: string[] | null }> {
    const row = await this.prisma.crmDashboard.findUnique({ where: { companyId_userId: { companyId: requireCompanyId(user), userId: user.id } } });
    return { boxes: row ? row.boxes.filter(known) : null };
  }

  async set(user: RequestUser, boxes: string[] | null): Promise<{ boxes: string[] | null }> {
    const key = { companyId: requireCompanyId(user), userId: user.id };
    if (boxes === null) {
      await this.prisma.crmDashboard.deleteMany({ where: key });
      return { boxes };
    }
    if (!boxes.every(known)) throw new BadRequestException('There is no such box');
    await this.prisma.crmDashboard.upsert({ where: { companyId_userId: key }, create: { ...key, boxes }, update: { boxes } });
    return { boxes };
  }
}
