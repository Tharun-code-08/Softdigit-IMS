import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { CrmFeature, CrmFeatureGuard } from '../setup/crm-feature.guard';
import { TemplateDto } from './inbox.dto';
import { TemplatesService } from './templates.service';

const uuid = new ParseUUIDPipe();

/** The company's own WhatsApp messages (#1092). */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@CrmFeature('inbox')
@Controller('crm/templates')
export class TemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  @RequirePermission('crm_lead:read')
  @Get()
  list(@CurrentUser() user: RequestUser) {
    return this.templates.list(user);
  }

  @RequirePermission('crm_config:write')
  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: TemplateDto) {
    return this.templates.create(user, dto);
  }

  @RequirePermission('crm_config:write')
  @Delete(':id')
  remove(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.templates.remove(user, id);
  }
}
