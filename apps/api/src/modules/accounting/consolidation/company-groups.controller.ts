import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';
import { CompanyGroupsService } from './company-groups.service';
import { AddGroupMemberDto, GroupReportQueryDto, LinkGroupPartyDto, SaveCompanyGroupDto } from './dto/company-group.dto';
import { GroupPartiesService } from './group-parties.service';
import { GroupReportsService } from './group-reports.service';

/**
 * The company group this company owns (accounting roadmap 2, slice 10.2a). Seeing it needs accounting:read; making,
 * renaming or ending it and changing its companies need accounting:close (and, to add a company, the same right there).
 */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
// Advanced accounting: Starter and Growth. Seeing the group stays open after a downgrade.
@RequiresPlanFeature('accounting_advanced')
@Controller('accounting/group')
export class CompanyGroupsController {
  constructor(private readonly groups: CompanyGroupsService) {}

  @RequirePermission('accounting:read')
  @Get()
  @ApiOperation({ summary: 'The group this company owns with its companies, or the group it is in' })
  state(@CurrentUser() user: RequestUser) {
    return this.groups.state(requireCompanyId(user));
  }

  @RequirePermission('accounting:close')
  @Post()
  @ApiOperation({ summary: 'Makes a group owned by this company, with this company in it' })
  create(@CurrentUser() user: RequestUser, @Body() dto: SaveCompanyGroupDto) {
    return this.groups.create(user, requireCompanyId(user), dto.name);
  }

  @RequirePermission('accounting:close')
  @Patch()
  @ApiOperation({ summary: 'Renames the group' })
  rename(@CurrentUser() user: RequestUser, @Body() dto: SaveCompanyGroupDto) {
    return this.groups.rename(user, requireCompanyId(user), dto.name);
  }

  @RequirePermission('accounting:close')
  @Delete()
  @ApiOperation({ summary: 'Ends the group; its companies and their books are untouched' })
  remove(@CurrentUser() user: RequestUser) {
    return this.groups.remove(user, requireCompanyId(user));
  }

  @RequirePermission('accounting:close')
  @Get('candidates')
  @ApiOperation({ summary: 'Your other companies, each with why it cannot be added when it cannot' })
  candidates(@CurrentUser() user: RequestUser) {
    return this.groups.candidates(user, requireCompanyId(user));
  }

  @RequirePermission('accounting:close')
  @Post('members')
  @ApiOperation({ summary: 'Adds a company you can close the books of, with its books in the group currency' })
  addMember(@CurrentUser() user: RequestUser, @Body() dto: AddGroupMemberDto) {
    return this.groups.addMember(user, requireCompanyId(user), dto.companyId);
  }

  @RequirePermission('accounting:close')
  @Delete('members/:companyId')
  @ApiOperation({ summary: 'Takes a company out of the group' })
  removeMember(@CurrentUser() user: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string) {
    return this.groups.removeMember(user, requireCompanyId(user), companyId);
  }
}

/**
 * Customers and suppliers that are other companies of the group (slice 10.2b), for group reports to take out what is
 * between them. Each company of the group, its parent or not, links its own. No plan gate: links stay readable and
 * can be cleared after a downgrade, and they post nothing. Seeing them needs accounting:read; changing them,
 * accounting:close.
 */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
@Controller('accounting/group/parties')
export class GroupPartiesController {
  constructor(private readonly parties: GroupPartiesService) {}

  @RequirePermission('accounting:read')
  @Get()
  @ApiOperation({ summary: "This company's customers and suppliers linked to other companies of its group" })
  list(@CurrentUser() user: RequestUser) {
    return this.parties.list(requireCompanyId(user));
  }

  @RequirePermission('accounting:close')
  @Put()
  @ApiOperation({ summary: 'Links a customer or supplier to another company of the group, or unlinks it' })
  link(@CurrentUser() user: RequestUser, @Body() dto: LinkGroupPartyDto) {
    return this.parties.link(user, requireCompanyId(user), dto);
  }
}

/**
 * Consolidated reports for the group this company owns (slice 10.2a). Need accounting:report here and in every company
 * of the group.
 */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
// Plus only: reading is the feature.
@RequiresPlanFeature('accounting_advanced', { reads: true })
@Controller('accounting/group/reports')
export class GroupReportsController {
  constructor(private readonly reports: GroupReportsService) {}

  @RequirePermission('accounting:report')
  @Get('trial-balance')
  @ApiOperation({ summary: "Group trial balance: every company's accounts joined on the parent's chart and added up" })
  trialBalance(@CurrentUser() user: RequestUser, @Query() query: GroupReportQueryDto) {
    return this.reports.trialBalance(user, requireCompanyId(user), query);
  }

  @RequirePermission('accounting:report')
  @Get('profit-and-loss')
  @ApiOperation({ summary: 'Group profit and loss: a column per company and the group total' })
  profitAndLoss(@CurrentUser() user: RequestUser, @Query() query: GroupReportQueryDto) {
    return this.reports.profitAndLoss(user, requireCompanyId(user), query);
  }

  @RequirePermission('accounting:report')
  @Get('balance-sheet')
  @ApiOperation({ summary: 'Group balance sheet at the end date: a column per company and the group total' })
  balanceSheet(@CurrentUser() user: RequestUser, @Query() query: GroupReportQueryDto) {
    return this.reports.balanceSheet(user, requireCompanyId(user), query);
  }
}
