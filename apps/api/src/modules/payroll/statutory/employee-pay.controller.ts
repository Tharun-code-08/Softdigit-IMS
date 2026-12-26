import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../../common/auth/hr-door.guard';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { OneNameInUsage } from '../../../common/decorators/one-name-in-usage.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { NamedFields, type Checked } from '../../hr-setup/refusals';
import { PayrollService } from '../payroll.service';
import { PayrollSwitchGuard } from '../setup/payroll-switch.guard';
import { CoversService } from './covers.service';
import {
  AcceptCoversDto, CoversAcceptedAnswerDto, CoversAnswerDto, CoversQuery, EmployeePayAnswerDto, EmployeePayQuery, EndPayLineDto, SetEsiDto, SetFactsDto, SetMaternityDto, SetPfDto, SetTaxDto,
  type CoversAcceptedDto, type CoversDto, type EmployeePayDto,
} from './employee-pay.dto';
import { EmployeePayService } from './employee-pay.service';

const FIELD = 'details.field names the field that is wrong.';
const MEANWHILE = 'CHANGED_MEANWHILE: details.by and details.at say who decided or entered something about the person and when.';
const NO_PERSON = 'No such person in the company.';

@ApiTags('payroll')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@OneNameInUsage()
@UseGuards(PayrollSwitchGuard)
@ApiResponse({ status: 403, description: 'PAYROLL_OFF: not switched on for the company. PAY_HIDDEN: only the Owner sees this pay. OWN_RECORD, PEOPLE_READ_ONLY: for changes. Or the right is missing.' })
@Controller('payroll')
export class EmployeePayController {
  constructor(
    private readonly pay: EmployeePayService,
    private readonly covers: CoversService,
    private readonly payroll: PayrollService,
  ) {}

  @RequirePermission('payroll:read')
  @Get('employees/:id/pay')
  @ApiOperation({ summary: 'The pay of a person, what of it counts for PF and ESI, and what is decided and open about both' })
  @ApiResponse({ status: 200, type: EmployeePayAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 404, description: NO_PERSON })
  get(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Query(new NamedFields(EmployeePayQuery)) { month }: Checked<EmployeePayQuery>): Promise<EmployeePayDto> {
    return this.pay.of(user, id, month);
  }

  @RequirePermission('payroll:manage')
  @Post('employees/:id/pf')
  @HttpCode(200)
  @ApiOperation({ summary: 'Decide whether a person is in PF from a month on. A second decision for the same month takes the place of the first' })
  @ApiBody({ type: SetPfDto })
  @ApiResponse({ status: 200, type: EmployeePayAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 404, description: NO_PERSON })
  @ApiResponse({ status: 409, description: `NOT_REGISTERED. ${MEANWHILE}` })
  setPf(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body(new NamedFields(SetPfDto)) dto: Checked<SetPfDto>): Promise<EmployeePayDto> {
    return this.pay.setPf(user, id, dto);
  }

  @RequirePermission('payroll:manage')
  @Post('employees/:id/esi')
  @HttpCode(200)
  @ApiOperation({ summary: 'The same for ESI' })
  @ApiBody({ type: SetEsiDto })
  @ApiResponse({ status: 200, type: EmployeePayAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 404, description: NO_PERSON })
  @ApiResponse({ status: 409, description: `NOT_REGISTERED. ${MEANWHILE}` })
  setEsi(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body(new NamedFields(SetEsiDto)) dto: Checked<SetEsiDto>): Promise<EmployeePayDto> {
    return this.pay.setEsi(user, id, dto);
  }

  @RequirePermission('payroll:manage')
  @Post('employees/:id/pt')
  @HttpCode(200)
  @ApiOperation({ summary: 'Decide about professional tax for a half-year: the amount, a later month, or both. With neither the choice goes' })
  @ApiBody({ type: SetTaxDto })
  @ApiResponse({ status: 200, type: EmployeePayAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 404, description: NO_PERSON })
  @ApiResponse({ status: 409, description: `TAX_FREE. PLACE_NOT_CONFIRMED: the place has no amounts for the half-year. ${MEANWHILE}` })
  setTax(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body(new NamedFields(SetTaxDto)) dto: Checked<SetTaxDto>): Promise<EmployeePayDto> {
    return this.pay.setTax(user, id, dto);
  }

  @RequirePermission('payroll:manage')
  @Post('employees/:id/statutory')
  @HttpCode(200)
  @ApiOperation({ summary: 'Save the facts that PF, ESI and the runs ask for. Only the Owner and HR see them' })
  @ApiBody({ type: SetFactsDto })
  @ApiResponse({ status: 200, type: EmployeePayAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 404, description: NO_PERSON })
  @ApiResponse({ status: 409, description: MEANWHILE })
  setFacts(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body(new NamedFields(SetFactsDto)) dto: Checked<SetFactsDto>): Promise<EmployeePayDto> {
    return this.pay.setFacts(user, id, dto);
  }

  @RequirePermission('payroll:manage')
  @Post('employees/:id/maternity')
  @HttpCode(200)
  @ApiOperation({ summary: 'Say who pays during maternity leave. It counts for 12 months. Only the Owner and HR see it' })
  @ApiBody({ type: SetMaternityDto })
  @ApiResponse({ status: 200, type: EmployeePayAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 404, description: NO_PERSON })
  @ApiResponse({ status: 409, description: MEANWHILE })
  setMaternity(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body(new NamedFields(SetMaternityDto)) dto: Checked<SetMaternityDto>): Promise<EmployeePayDto> {
    return this.pay.setMaternity(user, id, dto);
  }

  @RequirePermission('payroll:manage')
  @Post('structure/:lineId/end')
  @HttpCode(200)
  @ApiOperation({ summary: 'Take a pay part off somebody after a last day, with a reason. In the body, because addresses are logged' })
  @ApiBody({ type: EndPayLineDto })
  @ApiResponse({ status: 200, description: 'The line as DELETE answers it, or { waits: true } when the Owner has to say yes first' })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 404, description: 'No such pay line of the company.' })
  end(@CurrentUser() user: RequestUser, @Param('lineId', new ParseUUIDPipe()) lineId: string, @Body(new NamedFields(EndPayLineDto)) { lastDay, reason }: Checked<EndPayLineDto>) {
    return this.payroll.removeStructureLine(user, lineId, lastDay, reason);
  }

  @RequirePermission('payroll:read')
  @Get('covers')
  @ApiOperation({ summary: 'Who is in PF and in ESI, and about whom HR has to decide' })
  @ApiResponse({ status: 200, type: CoversAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  list(@CurrentUser() user: RequestUser, @Query(new NamedFields(CoversQuery)) query: Checked<CoversQuery>): Promise<CoversDto> {
    return this.covers.list(user, query);
  }

  @RequirePermission('payroll:manage')
  @Post('covers/accept')
  @HttpCode(200)
  @ApiOperation({ summary: 'Accept proposals as they were shown, for many people. Whoever cannot be saved is left, with the reason, and stops nobody else' })
  @ApiBody({ type: AcceptCoversDto })
  @ApiResponse({ status: 200, type: CoversAcceptedAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  accept(@CurrentUser() user: RequestUser, @Body(new NamedFields(AcceptCoversDto)) dto: Checked<AcceptCoversDto>): Promise<CoversAcceptedDto> {
    return this.covers.accept(user, dto);
  }
}
