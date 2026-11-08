import { Body, Controller, Get, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { UpdateRegionalSettingsDto } from './dto/regional-settings.dto';
import { RegionalSettingsService } from './regional-settings.service';

@ApiTags('regional-settings')
@ApiBearerAuth()
@RequiresModule('settings')
@Controller('regional-settings')
export class RegionalSettingsController {
  constructor(private readonly settings: RegionalSettingsService) {}

  @Get()
  @RequirePermission('company:read')
  get(@CurrentUser() user: RequestUser) { return this.settings.effective(user); }

  @Put()
  @RequirePermission('company:write')
  update(@CurrentUser() user: RequestUser, @Body() dto: UpdateRegionalSettingsDto) { return this.settings.update(user, dto); }
}
