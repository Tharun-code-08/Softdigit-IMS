import { Body, Controller, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsString } from 'class-validator';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { RequirePermission } from '@/common/decorators/require-permission.decorator';
import type { RequestUser } from '@/common/types/request-user';
import { DeliveryReconcileService } from './delivery-reconcile.service';

class ReconcileDeliveryDto {
  @IsString()
  readonly messageId?: string;

  @IsIn(['delivered', 'accepted', 'not_delivered'])
  readonly outcome?: 'delivered' | 'accepted' | 'not_delivered';

  @IsString()
  readonly reason?: string;

  @IsString()
  readonly evidence?: string;

  @IsBoolean()
  readonly confirm?: boolean;
}

/**
 * Reconciliation of a DELIVERY_UNKNOWN WhatsApp send (PR9.2 port).
 * The operator declares the outcome after consulting Meta, with a recorded
 * reason, recorded EVIDENCE of non-delivery and explicit confirmation. Every
 * decision is audit-logged; concurrent and repeated requests are rejected.
 */
@ApiTags('Agent Platform')
@ApiBearerAuth()
@Controller('agent-platform/ops')
export class DeliveryReconcileController {
  constructor(private readonly reconcile: DeliveryReconcileService) {}

  @RequirePermission('api:manage')
  @Post('reconcile-delivery')
  @ApiOperation({
    summary: 'Reconcile a DELIVERY_UNKNOWN WhatsApp send after consulting Meta',
    description:
      "'delivered' and 'accepted' mark the message SENT (never resent); 'not_delivered' re-queues exactly one safe resend.",
  })
  async reconcileDelivery(
    @CurrentUser() user: RequestUser,
    @Body() dto: ReconcileDeliveryDto,
  ) {
    if (!user.companyId || !dto.messageId || !dto.outcome) return null;
    return this.reconcile.reconcile(user.companyId, user.id, {
      messageId: dto.messageId,
      outcome: dto.outcome,
      reason: dto.reason ?? '',
      evidence: dto.evidence ?? '',
      confirm: dto.confirm === true,
    });
  }
}
