import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { CrmFeature, CrmFeatureGuard } from '../setup/crm-feature.guard';
import { CorrectPointsDto, UsePointsDto } from './loyalty.dto';
import { LoyaltyService } from './loyalty.service';

const uuid = new ParseUUIDPipe();

/** Points of customers (#1176). They change no invoice, price or payment. Switched on per company. */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@CrmFeature('loyalty')
@Controller('crm/loyalty')
export class LoyaltyController {
  constructor(private readonly loyalty: LoyaltyService) {}

  @RequirePermission('crm_lead:read')
  @Get('customers/:id')
  of(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.loyalty.of(user, id);
  }

  @RequirePermission('crm_lead:write')
  @Post('customers/:id/used')
  @HttpCode(200)
  @ApiOperation({ summary: 'Writes down that points were used. Nothing else happens' })
  use(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: UsePointsDto) {
    return this.loyalty.use(user, id, dto);
  }

  @RequirePermission('crm_lead:manage')
  @Post('customers/:id/correct')
  @HttpCode(200)
  correct(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: CorrectPointsDto) {
    return this.loyalty.correct(user, id, dto);
  }
}
