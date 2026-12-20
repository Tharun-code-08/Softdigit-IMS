import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { IsIn, IsString } from 'class-validator';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { RequirePermission } from '@/common/decorators/require-permission.decorator';
import type { RequestUser } from '@/common/types/request-user';
import { AiOpsService } from './ai-ops.service';

class ReconcileDeliveryDto {
  @IsString()
  readonly messageId?: string;

  @IsIn(['delivered', 'accepted', 'not_delivered'])
  readonly outcome?: 'delivered' | 'accepted' | 'not_delivered';

  @IsString()
  readonly reason?: string;

  @IsString()
  readonly evidence?: string;

  readonly confirm?: boolean;
}

/**
 * Tenant-facing AI operations view (PR-7): volume, spend by role/model,
 * tool-call health, latency, 👍/👎 feedback, and drift flags. This backs the
 * ops dashboard and the drift alarm — the per-turn data flows in from the
 * usage ledger (PR-2) and the feedback loop (PR-4).
 */
@ApiTags('Agent Platform')
@ApiBearerAuth()
@Controller('agent-platform/ops')
export class AiOpsController {
  constructor(private readonly ops: AiOpsService) {}

  @RequirePermission('api:manage')
  @Get('overview')
  @ApiOperation({ summary: 'AI operations overview: volume, spend, feedback, drift' })
  @ApiQuery({
    name: 'days',
    required: false,
    type: Number,
    description: 'Window in days (1–90, default 30; drift always looks back 14)',
  })
  async overview(@CurrentUser() user: RequestUser, @Query('days') daysQuery?: string) {
    if (!user.companyId) return null;
    const requested = Number(daysQuery ?? '30');
    const days = Number.isFinite(requested) ? requested : 30;
    return this.ops.overview(user.companyId, days);
  }

  @RequirePermission('api:manage')
  @Post('reconcile-delivery')
  @ApiOperation({
    summary: 'Reconcile a DELIVERY_UNKNOWN WhatsApp send after consulting Meta',
    description:
      "'delivered' marks the message SENT (never resent); 'not_delivered' re-queues exactly one safe resend.",
  })
  async reconcileDelivery(
    @CurrentUser() user: RequestUser,
    @Body() dto: ReconcileDeliveryDto,
  ) {
    if (!user.companyId || !dto.messageId || !dto.outcome) return null;
    return this.ops.reconcileDelivery(user.companyId, user.id, {
      messageId: dto.messageId,
      outcome: dto.outcome,
      reason: dto.reason ?? '',
      evidence: dto.evidence ?? '',
      confirm: dto.confirm === true,
    });
  }
}
