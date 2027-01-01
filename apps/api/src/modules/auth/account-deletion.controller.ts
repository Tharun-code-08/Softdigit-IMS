import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuditAction, OnboardingStage } from '@prisma/client';
import { Equals, IsEmail, IsIn, IsOptional, IsString, Length, Matches, MaxLength, MinLength } from 'class-validator';
import type { Request } from 'express';
import { PlatformStepUpGuard, RequirePlatformStepUp } from '../../common/auth/platform-step-up';
import { AllowStaff } from '../../common/decorators/allow-staff.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AllowDuringOnboarding } from '../../common/decorators/onboarding-stage.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { SystemAccess } from '../../common/decorators/system-access.decorator';
import { NativeOrCsrfGuard } from '../../common/guards/csrf.guard';
import type { RequestUser } from '../../common/types/request-user';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { AccountDeletionService, DELETE_WORD, type DeletionStatus } from './account-deletion.service';

const STATUSES: DeletionStatus[] = ['PENDING', 'CANCELLED', 'COMPLETED', 'REJECTED'];

export class AccountDeletionRequestDto {
  @ApiProperty({ enum: [DELETE_WORD], description: 'Typed by the person' })
  @Equals(DELETE_WORD, { message: `Type ${DELETE_WORD} to confirm.` })
  confirm!: string;
}

export class PublicAccountDeletionDto {
  @ApiProperty() @IsEmail() @MaxLength(254) email!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2048) turnstileToken?: string;
}

export class PublicAccountDeletionConfirmDto {
  @ApiProperty({ description: 'From the emailed link' })
  @IsString() @Length(43, 43) @Matches(/^[A-Za-z0-9_-]+$/)
  token!: string;
}

export class AccountDeletionQueryDto {
  @ApiPropertyOptional({ enum: STATUSES }) @IsOptional() @IsIn(STATUSES) status?: DeletionStatus;
}

export class AccountDeletionDecisionDto {
  @ApiProperty({ minLength: 3, maxLength: 500, description: 'Why; kept on the audit trail. A rejection reason is sent to the person' })
  @IsString() @MinLength(3) @MaxLength(500) reason!: string;
}

/** The person's own request to delete their account. Open during onboarding: nobody has to finish setting up to leave. */
@ApiTags('Auth')
@ApiBearerAuth()
@Controller('me/account-deletion')
export class AccountDeletionController {
  constructor(private readonly deletion: AccountDeletionService) {}

  @AllowDuringOnboarding(OnboardingStage.PROFILE, OnboardingStage.PLAN, OnboardingStage.SECURITY)
  @AllowStaff()
  @Get()
  @ApiOperation({ summary: 'What deleting my account would do, what is kept, and my open request' })
  describe(@CurrentUser() user: RequestUser) {
    return this.deletion.describe(user);
  }

  @AllowDuringOnboarding(OnboardingStage.PROFILE, OnboardingStage.PLAN, OnboardingStage.SECURITY)
  @AllowStaff()
  @UseGuards(NativeOrCsrfGuard)
  @Throttle({ auth: { ttl: 60_000, limit: 5 } })
  @Post()
  @HttpCode(200)
  @ApiOperation({ summary: 'Ask for my account to be deleted (a sole owner: step-up, and the workspace closes at once)' })
  request(@CurrentUser() user: RequestUser, @Body() _dto: AccountDeletionRequestDto, @Req() req: Request) {
    return this.deletion.request(user, req.headers as Record<string, unknown>);
  }

  @AllowDuringOnboarding(OnboardingStage.PROFILE, OnboardingStage.PLAN, OnboardingStage.SECURITY)
  @AllowStaff()
  @UseGuards(NativeOrCsrfGuard)
  @Throttle({ auth: { ttl: 60_000, limit: 5 } })
  @Delete()
  @ApiOperation({ summary: 'Cancel my open request' })
  cancel(@CurrentUser() user: RequestUser) {
    return this.deletion.cancel(user);
  }
}

/**
 * The same request from the website, for somebody who cannot or does not want to sign in. Nothing is written until the
 * emailed link proves the mailbox.
 */
@ApiTags('public')
@Controller('public/account-deletion')
export class PublicAccountDeletionController {
  constructor(private readonly deletion: AccountDeletionService) {}

  @Public()
  @SystemAccess('Finds the account by its email address to send a link to that mailbox; the visitor is not signed in')
  @Post()
  @HttpCode(200)
  @Throttle({ auth: { ttl: 60_000, limit: 5 } })
  @ApiOperation({ summary: 'Email a link that confirms a deletion request (same answer for unknown addresses)' })
  start(@Body() dto: PublicAccountDeletionDto) {
    return this.deletion.emailLink(dto.email, dto.turnstileToken);
  }

  @Public()
  @SystemAccess('Writes the deletion request of the person whose mailbox the emailed link proved; they are not signed in')
  @Post('confirm')
  @HttpCode(200)
  @Throttle({ auth: { ttl: 60_000, limit: 5 } })
  @ApiOperation({ summary: 'Confirm a deletion request with the emailed link' })
  confirm(@Body() dto: PublicAccountDeletionConfirmDto) {
    return this.deletion.confirmLink(dto.token);
  }
}

/** Deletion requests waiting to be handled. Platform admins only; every decision is audited. */
@ApiTags('platform')
@ApiBearerAuth()
@Controller('platform/account-deletions')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 60 } })
export class PlatformAccountDeletionsController {
  constructor(
    private readonly deletion: AccountDeletionService,
    private readonly platformAudit: PlatformAuditService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Account deletion requests, waiting ones first' })
  list(@Query() q: AccountDeletionQueryDto) {
    return this.deletion.list(q.status);
  }

  @Post(':id/complete')
  @HttpCode(200)
  @RequirePlatformStepUp()
  @UseGuards(PlatformStepUpGuard)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Erase the logins of this request (cannot be undone)' })
  async complete(@CurrentUser() admin: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AccountDeletionDecisionDto) {
    const { companyIds, userId, ...result } = await this.deletion.complete(id, admin.email, dto.reason);
    await this.platformAudit.logPlatformAction({
      userId: admin.id,
      adminEmail: admin.email,
      action: 'platform_account_deletion_complete',
      entityType: 'AccountDeletionRequest',
      entityId: id,
      reason: dto.reason,
      auditAction: AuditAction.UPDATE,
      oldValues: { status: 'PENDING' },
      extra: { status: result.status, forUserId: userId, loginsErased: result.loginsErased },
      copyCompanyIds: companyIds,
    });
    return result;
  }

  @Post(':id/reject')
  @HttpCode(200)
  @ApiOperation({ summary: 'Close a request without deleting anything; the person is told why' })
  async reject(@CurrentUser() admin: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: AccountDeletionDecisionDto) {
    const { companyIds, userId, ...result } = await this.deletion.reject(id, admin.email, dto.reason);
    await this.platformAudit.logPlatformAction({
      userId: admin.id,
      adminEmail: admin.email,
      action: 'platform_account_deletion_reject',
      entityType: 'AccountDeletionRequest',
      entityId: id,
      reason: dto.reason,
      auditAction: AuditAction.UPDATE,
      oldValues: { status: 'PENDING' },
      extra: { status: result.status, forUserId: userId, companyIds },
      tenantCopy: false,
    });
    return result;
  }
}
