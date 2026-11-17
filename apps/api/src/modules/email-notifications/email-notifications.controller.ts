import { RolesGuard } from '../../common/guards/roles.guard';
import { Body, Controller, Get, Param, Post, Put, Query, UseInterceptors, UseGuards } from '@nestjs/common';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { StripReadonlyBodyInterceptor } from '../../common/interceptors/strip-readonly-body.interceptor';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { PreviewEmailTemplateDto, UpdateEmailNotificationsDto } from './dto/update-email-notifications.dto';
import { EmailNotificationsService } from './email-notifications.service';
import { RequiresModule } from '../../common/config/requires-module.decorator';

@ApiTags('settings')
@ApiBearerAuth()
@UseInterceptors(new StripReadonlyBodyInterceptor())
@RequiresModule('settings')
@UseGuards(RolesGuard)
@RequirePermission('settings:read')
@Controller('settings/email-notifications')
export class EmailNotificationsController {
  constructor(private readonly emailNotifications: EmailNotificationsService) {}

  @Get()
  list(@CurrentUser() user: RequestUser, @Query('shopId') shopId?: string) {
    return this.emailNotifications.getEffectiveConfig(user, shopId?.trim() || null);
  }

  @RequirePermission('settings:write')
  @Put()
  updateCompanyDefaults(@CurrentUser() user: RequestUser, @Body() dto: UpdateEmailNotificationsDto) {
    return this.emailNotifications.saveCompanyDefaults(user, dto);
  }

  @RequirePermission('settings:write')
  @Put('shops/:shopId')
  updateShopOverrides(
    @CurrentUser() user: RequestUser,
    @Param('shopId') shopId: string,
    @Body() dto: UpdateEmailNotificationsDto,
  ) {
    return this.emailNotifications.saveShopOverrides(user, shopId, dto);
  }

  @RequirePermission('settings:write')
  @Post('preview')
  preview(@CurrentUser() user: RequestUser, @Body() dto: PreviewEmailTemplateDto) {
    return this.emailNotifications.previewTemplate(user, dto);
  }
}
