import { Body, Controller, Delete, Get, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';
import type { RequestUser } from '../../common/types/request-user';
import { ConnectWhatsAppBusinessDto, UpdateWhatsAppDocumentsDto } from './dto/whatsapp-business.dto';
import { WhatsAppBusinessService } from './whatsapp-business.service';

/**
 * The workspace's own WhatsApp Business number and the customer documents sent on it. Reading
 * is open on every plan, so the settings card can say which plan includes it; changes check
 * the plan in the service.
 */
@ApiTags('settings')
@ApiBearerAuth()
@RequiresModule('settings')
@UseGuards(RolesGuard)
@RequirePermission('settings:read')
@Controller('settings/whatsapp-business')
export class WhatsAppBusinessController {
  constructor(private readonly whatsapp: WhatsAppBusinessService) {}

  @Get()
  overview(@CurrentUser() user: RequestUser) {
    return this.whatsapp.overview(user);
  }

  @RequirePermission('settings:write')
  @Post('connect')
  connect(@CurrentUser() user: RequestUser, @Body() dto: ConnectWhatsAppBusinessDto) {
    return this.whatsapp.connect(user, dto);
  }

  @RequirePermission('settings:write')
  @Delete('connection')
  disconnect(@CurrentUser() user: RequestUser) {
    return this.whatsapp.disconnect(user);
  }

  @RequirePermission('settings:write')
  @Put('documents')
  updateDocuments(@CurrentUser() user: RequestUser, @Body() dto: UpdateWhatsAppDocumentsDto) {
    return this.whatsapp.updateDocuments(user, dto);
  }
}
