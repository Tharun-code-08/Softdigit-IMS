import { Controller, Get, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import type { Response } from 'express';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { DealListDto } from '../deals/deals.dto';
import { CrmFeature, CrmFeatureGuard } from '../setup/crm-feature.guard';
import { ListExportsService } from './list-exports.service';
import { sendCsv } from './send-csv';

class SearchDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) q?: string;
}

/** Stands before the controllers of deals and people: `deals/export` must not be taken for the id of a deal. */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@CrmFeature('export')
@Controller('crm')
export class ListExportsController {
  constructor(private readonly exports: ListExportsService) {}

  @RequirePermission('crm_lead:export')
  @Get('deals/export')
  @ApiOperation({ summary: 'The filtered list of deals as CSV, at most 10,000' })
  async deals(@CurrentUser() user: RequestUser, @Query() query: DealListDto, @Res() response: Response): Promise<void> {
    sendCsv(response, 'deals.csv', await this.exports.dealRows(user, query));
  }

  @RequirePermission('crm_lead:export')
  @Get('people/export')
  @ApiOperation({ summary: 'The people this person may see as CSV, at most 10,000' })
  async people(@CurrentUser() user: RequestUser, @Query() { q }: SearchDto, @Res() response: Response): Promise<void> {
    sendCsv(response, 'people.csv', await this.exports.peopleRows(user, q));
  }
}
