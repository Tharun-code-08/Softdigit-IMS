import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { CrmFeatureGuard } from '../setup/crm-feature.guard';
import { EraseDto } from './erasure.dto';
import { ErasureService } from './erasure.service';

const uuid = new ParseUUIDPipe();

/** A person's data deleted on request (#1171). The service lets only the Owner through, whatever a role holds. */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@Controller('crm')
export class ErasureController {
  constructor(private readonly erasures: ErasureService) {}

  @RequirePermission('crm_config:write')
  @Get('erasures')
  list(@CurrentUser() user: RequestUser) {
    return this.erasures.list(user);
  }

  @RequirePermission('crm_config:write')
  @Get('people/:id/erase')
  @ApiOperation({ summary: 'What deleting this person would remove, in every shop. Nothing is deleted' })
  preview(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.erasures.preview(user, id);
  }

  @RequirePermission('crm_config:write')
  @Post('people/:id/erase')
  @HttpCode(200)
  @ApiOperation({ summary: 'Deletes the data of this person for good. It cannot be taken back' })
  erase(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: EraseDto) {
    return this.erasures.erase(user, id, dto);
  }
}
