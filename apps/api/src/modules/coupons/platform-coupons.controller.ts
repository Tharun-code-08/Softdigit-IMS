import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { AuditAction } from '@prisma/client';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { CouponService } from './coupon.service';
import { CreateCouponDto, UpdateCouponDto } from './dto/coupon.dto';

@ApiTags('platform')
@Controller('platform/coupons')
@UseGuards(PlatformAdminGuard)
export class PlatformCouponsController {
  constructor(
    private readonly coupons: CouponService,
    private readonly platformAudit: PlatformAuditService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List subscription coupons with how many workspaces used each' })
  list() {
    return this.coupons.list();
  }

  @Post()
  @ApiOperation({ summary: 'Create a subscription coupon' })
  async create(@CurrentUser() user: RequestUser, @Body() dto: CreateCouponDto) {
    const { coupon, replayed } = await this.coupons.create(dto, user);
    if (!replayed) {
      await this.platformAudit.logPlatformAction({
        userId: user.id,
        adminEmail: user.email,
        action: 'platform_coupon_create',
        entityType: 'SubscriptionCoupon',
        entityId: coupon.id,
        recordCode: coupon.code,
        reason: dto.reason,
        auditAction: AuditAction.CREATE,
        extra: { coupon },
      });
    }
    return { ...coupon, redemptions: 0, replayed };
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Change a subscription coupon or switch it on/off' })
  async update(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateCouponDto,
  ) {
    const { before, after, replayed } = await this.coupons.update(id, dto, user);
    if (!replayed) {
      await this.platformAudit.logPlatformAction({
        userId: user.id,
        adminEmail: user.email,
        action: 'platform_coupon_update',
        entityType: 'SubscriptionCoupon',
        entityId: after.id,
        recordCode: after.code,
        reason: dto.reason,
        auditAction: AuditAction.UPDATE,
        oldValues: before as unknown as Record<string, unknown>,
        extra: { coupon: after },
      });
    }
    return { ...after, replayed };
  }
}
