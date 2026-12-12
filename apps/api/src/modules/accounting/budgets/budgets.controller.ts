import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { BudgetsService } from './budgets.service';
import { BudgetListQueryDto, BudgetVarianceQueryDto, CancelBudgetDto, SaveBudgetDto, SaveDistributionDto } from './dto/budget.dto';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';

/**
 * Budgets and monthly distributions (accounting roadmap 6.5). Reading needs accounting:read, the variance report
 * accounting:report, and setting budgets up accounting:close.
 */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
// Advanced accounting: Starter and Growth. Reads stay open after a downgrade.
@RequiresPlanFeature('accounting_advanced')
@Controller('accounting')
export class BudgetsController {
  constructor(private readonly budgets: BudgetsService) {}

  @RequirePermission('accounting:read')
  @Get('monthly-distributions')
  @ApiOperation({ summary: 'Monthly distributions: how a budget is spread over the months' })
  listDistributions(@CurrentUser() user: RequestUser) {
    return this.budgets.listDistributions(requireCompanyId(user));
  }

  @RequirePermission('accounting:close')
  @Post('monthly-distributions')
  @ApiOperation({ summary: 'Adds a monthly distribution (a share for each calendar month, adding up to 100%)' })
  createDistribution(@CurrentUser() user: RequestUser, @Body() dto: SaveDistributionDto) {
    return this.budgets.createDistribution(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:close')
  @Patch('monthly-distributions/:id')
  @ApiOperation({ summary: 'Changes a monthly distribution; the budgets using it are spread by its new shares' })
  updateDistribution(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveDistributionDto) {
    return this.budgets.updateDistribution(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:close')
  @Delete('monthly-distributions/:id')
  @ApiOperation({ summary: 'Deletes a monthly distribution no budget uses' })
  removeDistribution(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.budgets.removeDistribution(user, requireCompanyId(user), id);
  }

  @RequirePermission('accounting:report')
  @Get('budgets/variance')
  @ApiOperation({ summary: 'Budget against actual for a fiscal year: per cost center and account, to the end of a month and month by month' })
  variance(@CurrentUser() user: RequestUser, @Query() query: BudgetVarianceQueryDto) {
    return this.budgets.variance(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:report')
  // Downloading a report starts at Pro; the trial reads it on screen.
  @RequiresPlanFeature('report_export', { reads: true })
  @Get('budgets/variance/csv')
  @ApiOperation({ summary: 'The budget variance report as CSV' })
  async varianceCsv(@CurrentUser() user: RequestUser, @Query() query: BudgetVarianceQueryDto, @Res() res: Response) {
    const file = await this.budgets.varianceCsv(requireCompanyId(user), query);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file.filename}"` });
    res.send(file.content);
  }

  @RequirePermission('accounting:read')
  @Get('budgets')
  @ApiOperation({ summary: 'Budgets, newest fiscal year first' })
  list(@CurrentUser() user: RequestUser, @Query() query: BudgetListQueryDto) {
    return this.budgets.list(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:read')
  @Get('budgets/:id')
  @ApiOperation({ summary: 'One budget with each account spread over the months' })
  get(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.budgets.get(requireCompanyId(user), id);
  }

  @RequirePermission('accounting:close')
  @Post('budgets')
  @ApiOperation({ summary: 'Makes a draft budget for a cost center and fiscal year (one per cost center and year)' })
  create(@CurrentUser() user: RequestUser, @Body() dto: SaveBudgetDto) {
    return this.budgets.create(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:close')
  @Patch('budgets/:id')
  @ApiOperation({ summary: 'Changes a draft, or revises an active budget (the whole budget is sent)' })
  update(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveBudgetDto) {
    return this.budgets.update(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:close')
  @Post('budgets/:id/activate')
  @ApiOperation({ summary: 'Activates a draft: journals and supplier bills are checked against it from now on' })
  activate(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.budgets.activate(user, requireCompanyId(user), id);
  }

  @RequirePermission('accounting:close')
  @Post('budgets/:id/cancel')
  @ApiOperation({ summary: 'Cancels a budget: nothing is checked against it any more' })
  cancel(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelBudgetDto) {
    return this.budgets.cancel(user, requireCompanyId(user), id, dto.reason);
  }

  @RequirePermission('accounting:close')
  @Delete('budgets/:id')
  @ApiOperation({ summary: 'Deletes a draft budget' })
  remove(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.budgets.remove(user, requireCompanyId(user), id);
  }
}
