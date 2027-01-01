import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { CrmFeature, CrmFeatureGuard } from '../setup/crm-feature.guard';
import { ChangeEmailTemplateDto, EmailTemplateDto, MailAboutDto, StartMailDto } from './email.dto';
import { StartMailService } from './start-mail.service';

const uuid = new ParseUUIDPipe();

/** Mail that staff start, and its templates (#1171). Behind the Email switch of the CRM. */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@CrmFeature('email')
@Controller('crm')
export class EmailController {
  constructor(private readonly mails: StartMailService) {}

  @RequirePermission('crm_lead:write')
  @Post('emails')
  @HttpCode(200)
  @ApiOperation({ summary: 'Writes to the person of a lead, or to a person. The answer says which chat it is in' })
  start(@CurrentUser() user: RequestUser, @Body() dto: StartMailDto) {
    return this.mails.start(user, dto);
  }

  @RequirePermission('crm_lead:read')
  @Get('email-templates')
  templates(@CurrentUser() user: RequestUser) {
    return this.mails.templates(user);
  }

  @RequirePermission('crm_lead:write')
  @Get('email-templates/:id/filled')
  filled(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Query() of: MailAboutDto) {
    return this.mails.filled(user, id, of);
  }

  @RequirePermission('crm_config:write')
  @Post('email-templates')
  add(@CurrentUser() user: RequestUser, @Body() dto: EmailTemplateDto) {
    return this.mails.addTemplate(user, dto);
  }

  @RequirePermission('crm_config:write')
  @Patch('email-templates/:id')
  change(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: ChangeEmailTemplateDto) {
    return this.mails.changeTemplate(user, id, dto);
  }

  @RequirePermission('crm_config:write')
  @Delete('email-templates/:id')
  remove(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.mails.removeTemplate(user, id);
  }
}
