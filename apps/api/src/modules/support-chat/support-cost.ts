import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiUsagePurpose } from '@prisma/client';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';
import { allowanceMonthStart, allowanceNextMonthStart } from '../agent-platform/ai/usage/user-allowance.service';
import { supportConfig } from './support-config';

/** The support bot's monthly platform budget (SUPPORT_AI_MONTHLY_CAP_CENTS), across all companies. */
@Injectable()
export class SupportCostService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async spentMicros(now = new Date()): Promise<number> {
    const agg = await TenantContext.runWithSystemAccess(() =>
      this.prisma.aiUsageLog.aggregate({
        where: { purpose: AiUsagePurpose.SUPPORT, createdAt: { gte: allowanceMonthStart(now), lt: allowanceNextMonthStart(now) } },
        _sum: { costMicros: true },
      }),
    );
    return Number(agg._sum.costMicros ?? 0n);
  }

  capMicros(): number {
    return supportConfig(this.config).aiMonthlyCapCents * 10_000;
  }

  async hasRoom(now = new Date()): Promise<boolean> {
    const cap = this.capMicros();
    return cap > 0 && (await this.spentMicros(now)) < cap;
  }
}
