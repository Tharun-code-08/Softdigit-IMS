import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuditAction } from '@prisma/client';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { PhoneShareService, type PhoneShareStatus } from './phone-share.service';

const STATUSES: PhoneShareStatus[] = ['PENDING', 'APPROVED', 'REJECTED'];

export class PhoneRequestQueryDto {
  @ApiPropertyOptional({ enum: STATUSES }) @IsOptional() @IsIn(STATUSES) status?: PhoneShareStatus;
}

export class PhoneRequestDecisionDto {
  @ApiProperty({ minLength: 3, maxLength: 500, description: 'Why; kept on the audit trail' })
  @IsString() @MinLength(3) @MaxLength(500) reason!: string;
}

/** Accounts asking to use a mobile number another account has. Platform admins only; every decision is audited. */
@ApiTags('platform')
@ApiBearerAuth()
@Controller('platform/phone-requests')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 60 } })
export class PlatformPhoneRequestsController {
  constructor(
    private readonly share: PhoneShareService,
    private readonly platformAudit: PlatformAuditService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Requests to use a number on a second account, waiting ones first' })
  list(@Query() q: PhoneRequestQueryDto) {
    return this.share.list(q.status);
  }

  @Post(':id/approve')
  @ApiOperation({ summary: 'Let this account use the number too' })
  approve(@CurrentUser() admin: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PhoneRequestDecisionDto) {
    return this.decide(admin, id, true, dto.reason);
  }

  @Post(':id/reject')
  @ApiOperation({ summary: 'Refuse the number for this account' })
  reject(@CurrentUser() admin: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PhoneRequestDecisionDto) {
    return this.decide(admin, id, false, dto.reason);
  }

  private async decide(admin: RequestUser, id: string, approve: boolean, reason: string) {
    const { companyIds, userId, previousStatus, ...result } = await this.share.decide(id, approve, admin.email);
    if (result.changed) {
      await this.platformAudit.logPlatformAction({
        userId: admin.id,
        adminEmail: admin.email,
        action: approve ? 'platform_phone_request_approve' : 'platform_phone_request_reject',
        entityType: 'PhoneShareRequest',
        entityId: id,
        recordCode: result.phone,
        reason,
        auditAction: AuditAction.UPDATE,
        oldValues: { status: previousStatus },
        extra: { status: result.status, forUserId: userId },
        copyCompanyIds: companyIds,
      });
    }
    return result;
  }
}
