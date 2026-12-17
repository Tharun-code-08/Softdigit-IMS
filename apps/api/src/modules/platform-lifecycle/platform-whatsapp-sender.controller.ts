import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuditAction } from '@prisma/client';
import { IsNotEmpty, IsString, Matches, MaxLength, ValidateIf } from 'class-validator';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { TenantContext } from '@/common/tenant/tenant-context';
import type { RequestUser } from '@/common/types/request-user';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { WhatsAppSenderAdminService } from '../whatsapp-business/whatsapp-sender-admin.service';

export class SubmitWhatsAppTemplatesDto {
  @ApiProperty({ description: "Meta's phone number id of the account" })
  @IsString()
  @Matches(/^\d{1,30}$/)
  phoneNumberId!: string;
}

export class SetWhatsAppSenderDto {
  @ApiProperty({ nullable: true, description: 'null: automatic (the workspace’s own number, else the default)' })
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @Matches(/^\d{1,30}$/)
  phoneNumberId!: string | null;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason!: string;
}

/** The WhatsApp account a workspace's bills, invoices and receipts go from. */
@ApiTags('platform')
@ApiBearerAuth()
@Controller('platform/tenants/:companyId/whatsapp-sender')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 60 } })
export class PlatformWhatsAppSenderController {
  constructor(
    private readonly senders: WhatsAppSenderAdminService,
    private readonly platformAudit: PlatformAuditService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'The accounts this workspace may send from, their template status, and the one in use' })
  view(@Param('companyId', ParseUUIDPipe) companyId: string) {
    return this.senders.view(companyId);
  }

  @Post('templates')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Send the account any missing document templates and read back their approval' })
  async templates(@CurrentUser() admin: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() dto: SubmitWhatsAppTemplatesDto) {
    const view = await this.senders.submitTemplates(companyId, dto.phoneNumberId);
    await this.platformAudit.logPlatformAction({
      userId: admin.id,
      adminEmail: admin.email,
      companyId,
      action: 'platform_whatsapp_templates_submit',
      entityType: 'WhatsAppSender',
      entityId: companyId,
      auditAction: AuditAction.UPDATE,
      extra: { phoneNumberId: dto.phoneNumberId },
      tenantCopy: false,
    });
    return view;
  }

  @Put()
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Choose the account this workspace sends from, or go back to automatic' })
  async set(@CurrentUser() admin: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() dto: SetWhatsAppSenderDto) {
    const { before, view } = await this.senders.choose(companyId, dto.phoneNumberId);
    if (before !== dto.phoneNumberId) {
      // In the workspace's scope, so row-level security lets its own audit trail have the copy.
      await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, () =>
        this.platformAudit.logPlatformAction({
          userId: admin.id,
          adminEmail: admin.email,
          companyId,
          action: 'platform_whatsapp_sender_set',
          entityType: 'WhatsAppSender',
          entityId: companyId,
          reason: dto.reason,
          auditAction: AuditAction.UPDATE,
          oldValues: { phoneNumberId: before },
          extra: { phoneNumberId: dto.phoneNumberId },
        }),
      );
    }
    return view;
  }
}
