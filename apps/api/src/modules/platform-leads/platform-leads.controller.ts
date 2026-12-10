import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuditAction } from '@prisma/client';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { PlatformAuditService } from '../platform/platform-audit.service';
import { LeadNoteDto, LeadQueryDto, UpdateLeadDto } from './dto/sales-lead.dto';
import { SalesLeadsService } from './sales-leads.service';

/** Sales leads in the Control Center. Platform admins only; every change is audited with its reason. */
@ApiTags('platform')
@ApiBearerAuth()
@Controller('platform/leads')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 120 } })
export class PlatformLeadsController {
  constructor(
    private readonly leads: SalesLeadsService,
    private readonly platformAudit: PlatformAuditService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Leads, newest first, with a count per status' })
  list(@Query() q: LeadQueryDto) {
    return this.leads.list(q);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One lead with its notes' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.leads.get(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Change a lead\'s status, owner or follow-up day' })
  async update(@CurrentUser() admin: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateLeadDto) {
    const { before, after, changed } = await this.leads.update(id, dto);
    if (changed) {
      await this.platformAudit.logPlatformAction({
        userId: admin.id,
        adminEmail: admin.email,
        action: 'platform_sales_lead_update',
        entityType: 'SalesLead',
        entityId: id,
        recordCode: after.businessName,
        reason: dto.reason,
        auditAction: AuditAction.UPDATE,
        oldValues: { status: before.status, ownerEmail: before.ownerEmail, followUpOn: before.followUpOn },
        extra: { status: after.status, ownerEmail: after.ownerEmail, followUpOn: after.followUpOn },
        tenantCopy: false,
      });
    }
    return { ...after, changed };
  }

  @Post(':id/notes')
  @ApiOperation({ summary: 'Add a note to a lead' })
  async addNote(@CurrentUser() admin: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: LeadNoteDto) {
    const note = await this.leads.addNote(id, dto, admin.email);
    await this.platformAudit.logPlatformAction({
      userId: admin.id,
      adminEmail: admin.email,
      action: 'platform_sales_lead_note',
      entityType: 'SalesLead',
      entityId: id,
      auditAction: AuditAction.CREATE,
      tenantCopy: false,
    });
    return note;
  }
}
