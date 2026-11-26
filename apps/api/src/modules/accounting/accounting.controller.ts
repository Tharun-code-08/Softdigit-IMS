import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { ChartOfAccountsService } from './chart/chart-of-accounts.service';
import { CostCenterService } from './chart/cost-center.service';
import { CreateCostCenterDto } from './chart/dto/cost-center.dto';
import { CreateGlAccountDto, UpdateGlAccountDto } from './chart/dto/gl-account.dto';
import { AccountingReadinessService } from './core/accounting-readiness.service';
import { AccountingSetupService } from './core/accounting-setup.service';
import { AccountingStatusService } from './core/accounting-status.service';
import { CreateFiscalYearDto, SetPeriodStatusDto, SetUpBooksDto, UpdateBooksSettingsDto } from './core/dto/set-up-books.dto';
import { FiscalYearService } from './periods/fiscal-year.service';
import { TrialDocumentCap } from '../billing/decorators/trial-document-cap.decorator';

/**
 * Books administration (set-up, chart edits, fiscal years, period locks) needs
 * accounting:close; reading needs accounting:read.
 */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
@Controller('accounting')
export class AccountingController {
  constructor(
    private readonly statusService: AccountingStatusService,
    private readonly setup: AccountingSetupService,
    private readonly readinessService: AccountingReadinessService,
    private readonly chart: ChartOfAccountsService,
    private readonly fiscalYears: FiscalYearService,
    private readonly costCenters: CostCenterService,
  ) {}

  @RequirePermission('accounting:read')
  @Get('status')
  @ApiOperation({ summary: "Where the company's books stand, with its base currency and current fiscal year" })
  status(@CurrentUser() user: RequestUser) {
    return this.statusService.status(requireCompanyId(user));
  }

  @RequirePermission('accounting:close')
  @Post('setup')
  @ApiOperation({ summary: 'Set up the books: chart of accounts, current fiscal year and periods, cost centers' })
  setUp(@CurrentUser() user: RequestUser, @Body() dto: SetUpBooksDto) {
    return this.setup.setUp(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:read')
  @Get('readiness')
  @ApiOperation({ summary: 'The checks the books must pass before activation (blockers) and advice (warnings)' })
  readiness(@CurrentUser() user: RequestUser) {
    return this.readinessService.readiness(requireCompanyId(user));
  }

  @RequirePermission('accounting:close')
  @Post('activate')
  @ApiOperation({ summary: 'Activate the books: re-checks every blocker, then the books start today and stay on' })
  activate(@CurrentUser() user: RequestUser) {
    return this.readinessService.activate(user, requireCompanyId(user));
  }

  @RequirePermission('accounting:close')
  @Patch('settings')
  @ApiOperation({ summary: "Change the books' settings (journal approval threshold, company PAN)" })
  updateSettings(@CurrentUser() user: RequestUser, @Body() dto: UpdateBooksSettingsDto) {
    return this.setup.updateSettings(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:read')
  @Get('accounts')
  @ApiOperation({ summary: 'The chart of accounts, in code order (build the tree from parentId)' })
  accounts(@CurrentUser() user: RequestUser) {
    return this.chart.list(requireCompanyId(user));
  }

  @RequirePermission('accounting:close')
  @Post('accounts')
  @ApiOperation({ summary: 'Add an account or group under a group' })
  createAccount(@CurrentUser() user: RequestUser, @Body() dto: CreateGlAccountDto) {
    return this.chart.create(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:close')
  @Patch('accounts/:id')
  @ApiOperation({ summary: 'Rename, recode, retype, freeze or deactivate an account' })
  updateAccount(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateGlAccountDto) {
    return this.chart.update(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:read')
  @Get('fiscal-years')
  @ApiOperation({ summary: 'Fiscal years with their monthly periods' })
  listFiscalYears(@CurrentUser() user: RequestUser) {
    return this.fiscalYears.list(requireCompanyId(user));
  }

  @RequirePermission('accounting:close')
  @TrialDocumentCap('fiscal_years')
  @Post('fiscal-years')
  @ApiOperation({ summary: 'Add a fiscal year (by default the one after the latest) with its periods' })
  createFiscalYear(@CurrentUser() user: RequestUser, @Body() dto: CreateFiscalYearDto) {
    return this.fiscalYears.create(user, requireCompanyId(user), dto.startYear);
  }

  @RequirePermission('accounting:close')
  @Patch('periods/:id')
  @ApiOperation({ summary: 'Lock or reopen an accounting period' })
  setPeriodStatus(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: SetPeriodStatusDto) {
    return this.fiscalYears.setPeriodStatus(user, requireCompanyId(user), id, dto.status);
  }

  @RequirePermission('accounting:read')
  @Get('cost-centers')
  @ApiOperation({ summary: 'Cost centers, in code order' })
  listCostCenters(@CurrentUser() user: RequestUser) {
    return this.costCenters.list(requireCompanyId(user));
  }

  @RequirePermission('accounting:close')
  @Post('cost-centers')
  @ApiOperation({ summary: 'Add a cost center under a group' })
  createCostCenter(@CurrentUser() user: RequestUser, @Body() dto: CreateCostCenterDto) {
    return this.costCenters.create(user, requireCompanyId(user), dto);
  }
}
