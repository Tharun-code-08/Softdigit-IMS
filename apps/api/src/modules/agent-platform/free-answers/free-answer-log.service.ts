import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { allowanceMonthStart } from '../ai/usage/india-time';

export type FreeAnswerChannel = 'WHATSAPP' | 'ASSISTANT';
export type FreeAnswerTier = 'rule' | 'howto' | 'shortcut' | 'cache';

export type FreeAnswerEntry = { companyId: string; userId: string; channel: FreeAnswerChannel; tier: FreeAnswerTier; key: string };

/** Counts of questions answered without a model call. Which answer was given is kept; what the person typed is not. */
@Injectable()
export class FreeAnswerLogService {
  private readonly logger = new Logger(FreeAnswerLogService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Never fails the reply it counts. */
  async record(entry: FreeAnswerEntry): Promise<void> {
    try {
      await this.prisma.aiFreeAnswerLog.create({ data: entry });
    } catch (err) {
      this.logger.warn(`Could not count a free answer for company ${entry.companyId}: ${(err as Error).message}`);
    }
  }

  /** This person's free answers in this company since the month began (India time, like the allowance). */
  countThisMonth(companyId: string, userId: string): Promise<number> {
    return this.prisma.aiFreeAnswerLog.count({ where: { companyId, userId, createdAt: { gte: allowanceMonthStart(new Date()) } } });
  }
}
