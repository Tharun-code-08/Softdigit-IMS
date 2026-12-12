import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { AssetsService } from './assets.service';
import { CancelFixedAssetDto, DisposeFixedAssetDto, FixedAssetListQueryDto, IncomeTaxDepreciationQueryDto, SaveAssetCategoryDto, SaveFixedAssetDto } from './dto/asset.dto';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';

/**
 * Fixed assets (accounting roadmap 7.1a). Reading needs accounting:read; the register and depreciation, accounting:post;
 * categories (which accounts assets depreciate through), accounting:close.
 */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
// Advanced accounting: Starter and Growth. Reads stay open after a downgrade.
@RequiresPlanFeature('accounting_advanced')
@Controller('accounting')
export class AssetsController {
  constructor(private readonly assets: AssetsService) {}

  @RequirePermission('accounting:read')
  @Get('asset-categories')
  @ApiOperation({ summary: 'Asset categories: their accounts, method, useful life and residual value' })
  listCategories(@CurrentUser() user: RequestUser) {
    return this.assets.listCategories(requireCompanyId(user));
  }

  @RequirePermission('accounting:close')
  @Post('asset-categories/usual')
  @ApiOperation({ summary: 'Adds the usual categories not there yet (useful lives as in Schedule II of the Companies Act)' })
  addUsualCategories(@CurrentUser() user: RequestUser) {
    return this.assets.addUsualCategories(user, requireCompanyId(user));
  }

  @RequirePermission('accounting:close')
  @Post('asset-categories')
  @ApiOperation({ summary: 'Adds an asset category' })
  createCategory(@CurrentUser() user: RequestUser, @Body() dto: SaveAssetCategoryDto) {
    return this.assets.createCategory(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:close')
  @Patch('asset-categories/:id')
  @ApiOperation({ summary: 'Changes an asset category (its accounts stay once it has assets in use)' })
  updateCategory(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveAssetCategoryDto) {
    return this.assets.updateCategory(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:read')
  @Get('asset-categories/:id/bill-lines')
  @ApiOperation({ summary: 'Supplier bill lines charged to the category’s fixed asset account, to register assets from' })
  billLines(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.assets.billLines(requireCompanyId(user), id);
  }

  @RequirePermission('accounting:read')
  @Get('assets')
  @ApiOperation({ summary: 'The asset register, with each asset’s book value and next month of depreciation' })
  list(@CurrentUser() user: RequestUser, @Query() query: FixedAssetListQueryDto) {
    return this.assets.list(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:read')
  @Get('assets/reconciliation')
  @ApiOperation({ summary: 'The register against the ledger: cost per fixed asset account, depreciation per accumulated depreciation account' })
  reconciliation(@CurrentUser() user: RequestUser) {
    return this.assets.reconciliation(requireCompanyId(user));
  }

  @RequirePermission('accounting:post')
  @Post('assets/depreciation/run')
  @ApiOperation({ summary: 'Posts the months of depreciation that have ended, as the nightly job does' })
  async run(@CurrentUser() user: RequestUser) {
    const companyId = requireCompanyId(user);
    return this.assets.processDue(companyId, await this.assets.today(companyId), user.id);
  }

  @RequirePermission('accounting:report')
  @Get('assets/income-tax-depreciation')
  @ApiOperation({ summary: 'Income Tax depreciation for a fiscal year, per block of assets (a report only: nothing is posted for it)' })
  incomeTaxDepreciation(@CurrentUser() user: RequestUser, @Query() query: IncomeTaxDepreciationQueryDto) {
    return this.assets.incomeTaxDepreciation(requireCompanyId(user), query.fiscalYearId);
  }

  @RequirePermission('accounting:report')
  // Downloading a report starts at Pro; the trial reads it on screen.
  @RequiresPlanFeature('report_export', { reads: true })
  @Get('assets/income-tax-depreciation/csv')
  @ApiOperation({ summary: 'The Income Tax depreciation report as CSV' })
  async incomeTaxDepreciationCsv(@CurrentUser() user: RequestUser, @Query() query: IncomeTaxDepreciationQueryDto, @Res() res: Response) {
    const file = await this.assets.incomeTaxDepreciationCsv(requireCompanyId(user), query.fiscalYearId);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file.filename}"` });
    res.send(file.content);
  }

  @RequirePermission('accounting:read')
  @Get('assets/:id')
  @ApiOperation({ summary: 'One asset with its depreciation month by month (for a draft, as it would be)' })
  get(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.assets.get(requireCompanyId(user), id);
  }

  @RequirePermission('accounting:post')
  @Post('assets')
  @ApiOperation({ summary: 'Enters an asset as a draft (nothing is posted for its cost: that comes from its bill or journal)' })
  create(@CurrentUser() user: RequestUser, @Body() dto: SaveFixedAssetDto) {
    return this.assets.create(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:post')
  @Patch('assets/:id')
  @ApiOperation({ summary: 'Changes a draft asset' })
  update(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveFixedAssetDto) {
    return this.assets.update(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:post')
  @Post('assets/:id/activate')
  @ApiOperation({ summary: 'Puts a draft into use: its depreciation schedule is made' })
  activate(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.assets.activate(user, requireCompanyId(user), id);
  }

  @RequirePermission('accounting:post')
  @Post('assets/:id/cancel')
  @ApiOperation({ summary: 'Cancels an asset entered by mistake: its posted depreciation is reversed' })
  cancel(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelFixedAssetDto) {
    return this.assets.cancel(user, requireCompanyId(user), id, dto.reason);
  }

  @RequirePermission('accounting:post')
  @Post('assets/:id/dispose')
  @ApiOperation({ summary: 'Disposes of an asset in use (sold or scrapped): depreciation to the day, then its cost and depreciation leave the books with the gain or loss' })
  dispose(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DisposeFixedAssetDto) {
    return this.assets.dispose(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:post')
  @Delete('assets/:id')
  @ApiOperation({ summary: 'Deletes a draft asset' })
  remove(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.assets.remove(user, requireCompanyId(user), id);
  }
}
