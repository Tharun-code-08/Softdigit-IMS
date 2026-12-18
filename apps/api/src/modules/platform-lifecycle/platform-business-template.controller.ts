import { Body, Controller, Get, Param, ParseUUIDPipe, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuditAction } from '@prisma/client';
import { IsNotEmpty, IsString, MaxLength, ValidateIf } from 'class-validator';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { TenantContext } from '@/common/tenant/tenant-context';
import type { RequestUser } from '@/common/types/request-user';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { PlatformBusinessTemplateService } from './platform-business-template.service';

export class SetBusinessTemplateDto {
  @ApiProperty({ nullable: true, description: 'The template key (for example guest-house); null: none' })
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(60)
  template!: string | null;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason!: string;
}

/** The industry a workspace runs on. Workspaces cannot change it; only a platform administrator can, here. */
@ApiTags('platform')
@ApiBearerAuth()
@Controller('platform/tenants/:companyId/business-template')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 60 } })
export class PlatformBusinessTemplateController {
  constructor(
    private readonly templates: PlatformBusinessTemplateService,
    private readonly platformAudit: PlatformAuditService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'The business template this workspace runs on, and the ones it can be set to' })
  view(@Param('companyId', ParseUUIDPipe) companyId: string) {
    return this.templates.view(companyId);
  }

  @Put()
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Set the workspace\'s business template (or none). Audited with a reason' })
  async set(@CurrentUser() admin: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() dto: SetBusinessTemplateDto) {
    const { before, view } = await this.templates.set(companyId, dto.template);
    if (before !== dto.template) {
      // In the workspace's scope, so row-level security lets its own audit trail have the copy.
      await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, () =>
        this.platformAudit.logPlatformAction({
          userId: admin.id,
          adminEmail: admin.email,
          companyId,
          action: 'platform_business_template_set',
          entityType: 'BusinessTemplate',
          entityId: companyId,
          reason: dto.reason,
          auditAction: AuditAction.UPDATE,
          oldValues: { template: before },
          extra: { template: dto.template },
        }),
      );
    }
    return view;
  }
}
