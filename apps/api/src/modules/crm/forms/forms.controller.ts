import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { CrmFeature, CrmFeatureGuard } from '../setup/crm-feature.guard';
import { FormDto, FormQrDto, FormSecretDto } from './forms.dto';
import { FormsService } from './forms.service';

const uuid = new ParseUUIDPipe();

/** The company's lead forms (#1092). The list says which doors are switched on; making a form needs the forms switch. */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@Controller('crm')
export class FormsController {
  constructor(private readonly forms: FormsService) {}

  @RequirePermission('crm_config:write')
  @CrmFeature('forms')
  @Get('forms')
  list(@CurrentUser() user: RequestUser) {
    return this.forms.list(user);
  }

  @RequirePermission('crm_config:write')
  @CrmFeature('forms')
  @Post('forms')
  create(@CurrentUser() user: RequestUser, @Body() dto: FormDto) {
    return this.forms.create(user, dto);
  }

  @RequirePermission('crm_config:write')
  @CrmFeature('forms')
  @Put('forms/:id')
  update(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: FormDto) {
    return this.forms.update(user, id, dto);
  }

  @RequirePermission('crm_config:write')
  @CrmFeature('forms')
  @Post('forms/:id/secret')
  secret(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: FormSecretDto) {
    return this.forms.secret(user, id, dto.kind);
  }

  @RequirePermission('crm_config:write')
  @CrmFeature('forms')
  @Post('form-codes')
  qr(@Body() dto: FormQrDto) {
    return this.forms.qr(dto.text);
  }

  @RequirePermission('crm_lead:read')
  @Get('leads/:leadId/submissions')
  ofLead(@CurrentUser() user: RequestUser, @Param('leadId', uuid) leadId: string) {
    return this.forms.ofLead(user, leadId);
  }

  @RequirePermission('crm_lead:read')
  @Get('leads/:leadId/submissions/files/:fileId')
  async file(@CurrentUser() user: RequestUser, @Param('leadId', uuid) leadId: string, @Param('fileId', uuid) fileId: string, @Res() response: Response): Promise<void> {
    const file = await this.forms.file(user, leadId, fileId);
    // Never shown in the page: it came from a stranger.
    response.set({ 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
    response.send(file.content);
  }
}
