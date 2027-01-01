import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { CrmFeature, CrmFeatureGuard } from '../setup/crm-feature.guard';
import { SiteChatDto } from './site-chats.dto';
import { SiteChatsService } from './site-chats.service';

/** The chat boxes of the company's website (#1175). Switched on per company; the chats themselves are in the inbox. */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@CrmFeature('siteChat')
@RequirePermission('crm_config:write')
@Controller('crm/site-chats')
export class SiteChatsController {
  constructor(private readonly chats: SiteChatsService) {}

  @Get()
  list(@CurrentUser() user: RequestUser) {
    return this.chats.list(user);
  }

  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: SiteChatDto) {
    return this.chats.create(user, dto);
  }

  @Put(':id')
  update(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: SiteChatDto) {
    return this.chats.update(user, id, dto);
  }
}
