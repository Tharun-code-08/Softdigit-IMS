import { Body, Controller, Get, Header, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages, RequireHrCode } from '../../../common/auth/hr-door.guard';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { OneNameInUsage } from '../../../common/decorators/one-name-in-usage.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { NamedFields, type Checked } from '../../hr-setup/refusals';
import { PayrollSwitchGuard } from '../setup/payroll-switch.guard';
import {
  AdvanceLimitsAnswerDto, type AdvanceLimitsDto, ChangeAdvanceDto, CloseOwedDto, GiveAdvanceDto, LimitsQuery, OwedAnswerDto, type OwedDto, OwedListAnswerDto, OwedQuery, PayBackDto, TakeBackPaymentDto,
} from './advances.dto';
import { AdvancesService } from './advances.service';

const FIELD = 'details.field names the field that is wrong. Nothing was saved.';
const KEY = 'KEY_USED: the key came with something else before.';
const Id = () => Param('id', new ParseUUIDPipe());

/** What people owe the company. The server moves no money: it records what was given and paid back, and the runs take the rest from the pay. */
@ApiTags('payroll')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
// Its own name would tell that somebody has an advance of whom nobody else is told.
@OneNameInUsage('PayrollController')
@UseGuards(PayrollSwitchGuard)
@ApiResponse({ status: 403, description: 'PAYROLL_OFF: not switched on for the company. PAY_HIDDEN: only the Owner sees this pay. OWN_RECORD, HR_CODE_REQUIRED: on a change. Or the right is missing.' })
@Controller('payroll/advances')
export class AdvancesController {
  constructor(private readonly advances: AdvancesService) {}

  @RequirePermission('payroll:read')
  @Header('Cache-Control', 'no-store')
  @Get()
  @ApiOperation({ summary: 'Advances, pay that was too much, and deductions that did not fit: the open ones first, by name' })
  @ApiQuery({ name: 'show', enum: ['open', 'all'], required: false })
  @ApiQuery({ name: 'employeeId', required: false })
  @ApiResponse({ status: 200, type: OwedListAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  list(@CurrentUser() user: RequestUser, @Query(new NamedFields(OwedQuery)) query: Checked<OwedQuery>): Promise<OwedDto[]> {
    return this.advances.list(user, query);
  }

  @RequirePermission('payroll:manage')
  @Header('Cache-Control', 'no-store')
  @Get('limits')
  @ApiOperation({ summary: 'How much an advance of a person can be, and from which month on it can be taken' })
  @ApiQuery({ name: 'employeeId' })
  @ApiQuery({ name: 'givenOn', example: '2027-01-20' })
  @ApiResponse({ status: 200, type: AdvanceLimitsAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 404, description: 'No such person in the company.' })
  @ApiResponse({ status: 409, description: 'NOT_STARTED. NO_PAY: no pay is set for the person. PART_NOT_SET: a part of it has no kind yet.' })
  limits(@CurrentUser() user: RequestUser, @Query(new NamedFields(LimitsQuery)) { employeeId, givenOn }: Checked<LimitsQuery>): Promise<AdvanceLimitsDto> {
    return this.advances.limits(user, employeeId, givenOn);
  }

  @RequirePermission('payroll:manage')
  @RequireHrCode()
  @Post()
  @ApiOperation({ summary: 'Record an advance that was given, with the plan by which the runs take it back' })
  @ApiBody({ type: GiveAdvanceDto })
  @ApiResponse({ status: 201, type: OwedAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 404, description: 'No such person in the company.' })
  @ApiResponse({ status: 409, description: `NOT_STARTED. NO_PAY, PART_NOT_SET: as for the limits. ${KEY}` })
  give(@CurrentUser() user: RequestUser, @Body(new NamedFields(GiveAdvanceDto)) dto: Checked<GiveAdvanceDto>): Promise<OwedDto> {
    return this.advances.give(user, dto);
  }

  @RequirePermission('payroll:manage')
  @Patch(':id')
  @ApiOperation({ summary: 'Another cut a month, or months in which nothing is taken' })
  @ApiBody({ type: ChangeAdvanceDto })
  @ApiResponse({ status: 200, type: OwedAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 404, description: 'Nothing like this in the company, or nothing that this reader is told of.' })
  @ApiResponse({ status: 409, description: 'NOT_STARTED. CHANGED_MEANWHILE: details.by and details.at say who changed it and when. NOT_AN_ADVANCE. NOTHING_LEFT. NO_PAY, PART_NOT_SET: only with another cut.' })
  change(@CurrentUser() user: RequestUser, @Id() id: string, @Body(new NamedFields(ChangeAdvanceDto)) dto: Checked<ChangeAdvanceDto>): Promise<OwedDto> {
    return this.advances.change(user, id, dto);
  }

  @RequirePermission('payroll:manage')
  @RequireHrCode()
  @Post(':id/paid-back')
  @ApiOperation({ summary: 'Record money that came back outside payroll' })
  @ApiBody({ type: PayBackDto })
  @ApiResponse({ status: 201, type: OwedAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 404, description: 'Nothing like this in the company, or nothing that this reader is told of.' })
  @ApiResponse({ status: 409, description: `NOT_STARTED. NOTHING_LEFT. RUN_NOT_APPROVED: the run that found it is in review. ${KEY}` })
  payBack(@CurrentUser() user: RequestUser, @Id() id: string, @Body(new NamedFields(PayBackDto)) dto: Checked<PayBackDto>): Promise<OwedDto> {
    return this.advances.payBack(user, id, dto);
  }

  @RequirePermission('payroll:manage')
  @RequireHrCode()
  @Post(':id/close')
  @ApiOperation({ summary: 'Give up the rest, or say that an advance was entered by mistake' })
  @ApiBody({ type: CloseOwedDto })
  @ApiResponse({ status: 201, type: OwedAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 404, description: 'Nothing like this in the company, or nothing that this reader is told of.' })
  @ApiResponse({ status: 409, description: `NOT_STARTED. NOTHING_LEFT. CHANGED_MEANWHILE: another amount is left than the page showed. ALREADY_USED: something was taken or paid back, so it was no mistake, or a run in review has cut it, which has to go back first. RUN_NOT_APPROVED. ${KEY}` })
  close(@CurrentUser() user: RequestUser, @Id() id: string, @Body(new NamedFields(CloseOwedDto)) dto: Checked<CloseOwedDto>): Promise<OwedDto> {
    return this.advances.close(user, id, dto);
  }

  @RequirePermission('payroll:manage')
  @RequireHrCode()
  @Post(':id/paid-back/:paymentId/take-back')
  @HttpCode(200)
  @ApiOperation({ summary: 'Take back a payment or a closing. Asked for twice it is done once' })
  @ApiBody({ type: TakeBackPaymentDto })
  @ApiResponse({ status: 200, type: OwedAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 404, description: 'Nothing like this in the company, or nothing that this reader is told of.' })
  @ApiResponse({ status: 409, description: 'NOT_STARTED. OVER_THE_LIMIT: another advance was given or opened again since this one was closed, and both together are too much.' })
  takeBack(
    @CurrentUser() user: RequestUser, @Id() id: string, @Param('paymentId', new ParseUUIDPipe()) paymentId: string, @Body(new NamedFields(TakeBackPaymentDto)) { reason }: Checked<TakeBackPaymentDto>,
  ): Promise<OwedDto> {
    return this.advances.takeBack(user, id, paymentId, reason);
  }
}
