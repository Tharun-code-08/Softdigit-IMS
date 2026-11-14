import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { AssignTermsDto, ListAssignmentsDto, PreviewTermsDto, SaveModeOfPaymentDto, SaveTermsDto, ScheduleQueryDto } from './terms.dto';
import { TermsService } from './terms.service';

/**
 * Payment terms and modes of payment. Reading needs accounting:read; setting a
 * customer's or supplier's default terms needs accounting:post; changing
 * templates and modes of payment (company configuration) needs accounting:close.
 */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
@Controller('accounting')
export class TermsController {
  constructor(private readonly terms: TermsService) {}

  @RequirePermission('accounting:read')
  @Get('payment-terms')
  @ApiOperation({ summary: 'Payment terms templates with their lines' })
  list(@CurrentUser() user: RequestUser) {
    return this.terms.list(requireCompanyId(user));
  }

  @RequirePermission('accounting:close')
  @Post('payment-terms')
  @ApiOperation({ summary: 'Add payment terms (portions must add up to 100%)' })
  create(@CurrentUser() user: RequestUser, @Body() dto: SaveTermsDto) {
    return this.terms.create(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:close')
  @Post('payment-terms/defaults')
  @ApiOperation({ summary: 'Add the starting templates (Net 15/30/45, …) the company does not have yet' })
  addDefaults(@CurrentUser() user: RequestUser) {
    return this.terms.addDefaults(user, requireCompanyId(user));
  }

  @RequirePermission('accounting:read')
  @Get('payment-terms/assignments')
  @ApiOperation({ summary: 'Customers and suppliers with default terms of their own' })
  assignments(@CurrentUser() user: RequestUser, @Query() query: ListAssignmentsDto) {
    return this.terms.assignments(requireCompanyId(user), query.partyType);
  }

  @RequirePermission('accounting:post')
  @Put('payment-terms/assignments')
  @ApiOperation({ summary: "Set (or clear) a customer's or supplier's default terms" })
  assign(@CurrentUser() user: RequestUser, @Body() dto: AssignTermsDto) {
    return this.terms.assign(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:close')
  @Put('payment-terms/:id')
  @ApiOperation({ summary: "Replace payment terms' name, lines and whether they are in use" })
  update(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: SaveTermsDto) {
    return this.terms.update(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:read')
  @Post('payment-terms/:id/preview')
  @ApiOperation({ summary: 'The schedule these terms would give a document of this date and amount' })
  preview(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: PreviewTermsDto) {
    return this.terms.preview(requireCompanyId(user), id, dto.documentDate, dto.amount);
  }

  @RequirePermission('accounting:read')
  @Get('payment-schedules')
  @ApiOperation({ summary: "An invoice's or bill's instalments, with what is paid of each" })
  schedule(@CurrentUser() user: RequestUser, @Query() query: ScheduleQueryDto) {
    return this.terms.schedule(requireCompanyId(user), query.documentType, query.documentId);
  }

  @RequirePermission('accounting:read')
  @Get('modes-of-payment')
  @ApiOperation({ summary: 'Modes of payment and the accounts they move money through' })
  listModes(@CurrentUser() user: RequestUser) {
    return this.terms.listModes(requireCompanyId(user));
  }

  @RequirePermission('accounting:close')
  @Post('modes-of-payment')
  @ApiOperation({ summary: 'Add a mode of payment' })
  createMode(@CurrentUser() user: RequestUser, @Body() dto: SaveModeOfPaymentDto) {
    return this.terms.createMode(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:close')
  @Put('modes-of-payment/:id')
  @ApiOperation({ summary: 'Change a mode of payment' })
  updateMode(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: SaveModeOfPaymentDto) {
    return this.terms.updateMode(user, requireCompanyId(user), id, dto);
  }
}
