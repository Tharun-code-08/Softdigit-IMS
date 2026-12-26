import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages, RequireHrCode } from '../../../common/auth/hr-door.guard';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { NamedFields, type Checked } from '../../hr-setup/refusals';
import { LocalBodiesService } from './local-bodies.service';
import {
  ConfirmLocalBodyDto, LocalBodiesAnswerDto, NewLocalBodyDto, PaySetupAnswerDto, PaySetupQuery, SavePaySetupDto, ShopPlaceDto, StartPayrollDto, TakeBackStartQuery,
  VersionQuery, type LocalBodiesDto, type PaySetupDto,
} from './pay-setup.dto';
import { PaySetupService } from './pay-setup.service';
import { PayrollSwitchGuard } from './payroll-switch.guard';

const FIELD = 'details.field names the field that is wrong.';
const MEANWHILE = 'CHANGED_MEANWHILE: details.by and details.at say who changed something here and when.';

@ApiTags('payroll')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(PayrollSwitchGuard)
@ApiResponse({ status: 403, description: 'PAYROLL_OFF: not switched on for the company. OWNER_ONLY: only the Owner starts the new payroll and takes the start back. Or the right is missing.' })
@Controller('payroll')
export class PaySetupController {
  constructor(
    private readonly setup: PaySetupService,
    private readonly places: LocalBodiesService,
  ) {}

  @RequirePermission('payroll:read')
  @Get('setup')
  @ApiOperation({ summary: 'What the company has entered for the new payroll, and what is still missing for a month' })
  @ApiResponse({ status: 200, type: PaySetupAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  get(@CurrentUser() user: RequestUser, @Query(new NamedFields(PaySetupQuery)) { month }: Checked<PaySetupQuery>): Promise<PaySetupDto> {
    return this.setup.get(user, month);
  }

  @RequirePermission('payroll:manage')
  @Patch('setup')
  @ApiOperation({ summary: 'Save the registration for PF and ESI, and the default shop' })
  @ApiBody({ type: SavePaySetupDto })
  @ApiResponse({ status: 200, type: PaySetupAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 409, description: `STAYS_REGISTERED, DEFAULT_SHOP_NEEDED: after the start. ${MEANWHILE}` })
  save(@CurrentUser() user: RequestUser, @Body(new NamedFields(SavePaySetupDto)) dto: Checked<SavePaySetupDto>): Promise<PaySetupDto> {
    return this.setup.save(user, dto);
  }

  @RequirePermission('payroll:manage')
  @RequireHrCode()
  @Post('start')
  @HttpCode(200)
  @ApiOperation({ summary: 'Start the new payroll: from this month on it makes the runs. For the Owner alone' })
  @ApiBody({ type: StartPayrollDto })
  @ApiResponse({ status: 200, type: PaySetupAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 409, description: `ALREADY_STARTED. NOT_READY: details.open lists what is open, each with code, text and link. ${MEANWHILE}` })
  start(@CurrentUser() user: RequestUser, @Body(new NamedFields(StartPayrollDto)) dto: Checked<StartPayrollDto>): Promise<PaySetupDto> {
    return this.setup.start(user, dto);
  }

  @RequirePermission('payroll:manage')
  @RequireHrCode()
  @Delete('start')
  @ApiOperation({ summary: 'Take the start back: the older payroll makes the runs again. For the Owner alone' })
  @ApiQuery({ name: 'bringBack', enum: ['true', 'false'] })
  @ApiQuery({ name: 'version', type: 'integer' })
  @ApiResponse({ status: 200, type: PaySetupAnswerDto })
  @ApiResponse({ status: 409, description: `NOT_STARTED, RUN_NOT_DRAFT, PART_SWITCHED_OFF. ADVANCES_OPEN: details.people have an advance that is not paid back. PERCENT_LINES: details.people have a percentage in their pay. ${MEANWHILE}` })
  takeBackStart(@CurrentUser() user: RequestUser, @Query(new NamedFields(TakeBackStartQuery)) { bringBack, version }: Checked<TakeBackStartQuery>): Promise<PaySetupDto> {
    return this.setup.takeBackStart(user, bringBack === 'true', version);
  }

  @RequirePermission('payroll:read')
  @Get('local-bodies')
  @ApiOperation({ summary: 'The towns and villages that take professional tax, with their confirmed amounts, and the place of each shop' })
  @ApiResponse({ status: 200, type: LocalBodiesAnswerDto })
  list(@CurrentUser() user: RequestUser): Promise<LocalBodiesDto> {
    return this.places.list(user);
  }

  @RequirePermission('payroll:manage')
  @Post('local-bodies')
  @ApiOperation({ summary: 'Add a town, Chennai or a village' })
  @ApiBody({ type: NewLocalBodyDto })
  @ApiResponse({ status: 201, type: LocalBodiesAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 409, description: `NAME_TAKEN. ${MEANWHILE}` })
  add(@CurrentUser() user: RequestUser, @Body(new NamedFields(NewLocalBodyDto)) dto: Checked<NewLocalBodyDto>): Promise<LocalBodiesDto> {
    return this.places.add(user, dto);
  }

  @RequirePermission('payroll:manage')
  @Post('local-bodies/:id/confirm')
  @HttpCode(200)
  @ApiOperation({ summary: 'Confirm the amounts of a place from a half-year on' })
  @ApiBody({ type: ConfirmLocalBodyDto })
  @ApiResponse({ status: 200, type: LocalBodiesAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 404, description: 'No such place of the company.' })
  @ApiResponse({ status: 409, description: MEANWHILE })
  confirm(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body(new NamedFields(ConfirmLocalBodyDto)) dto: Checked<ConfirmLocalBodyDto>): Promise<LocalBodiesDto> {
    return this.places.confirm(user, id, dto);
  }

  @RequirePermission('payroll:manage')
  @Delete('local-bodies/:id')
  @ApiOperation({ summary: 'Remove a place that no shop is in' })
  @ApiQuery({ name: 'version', type: 'integer' })
  @ApiResponse({ status: 200, type: LocalBodiesAnswerDto })
  @ApiResponse({ status: 404, description: 'No such place of the company.' })
  @ApiResponse({ status: 409, description: `PLACE_IN_USE. ${MEANWHILE}` })
  remove(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Query(new NamedFields(VersionQuery)) { version }: Checked<VersionQuery>): Promise<LocalBodiesDto> {
    return this.places.remove(user, id, version);
  }

  @RequirePermission('payroll:manage')
  @Put('shops/:shopId/place')
  @ApiOperation({ summary: 'Say in which state a shop is, and in Tamil Nadu in which town or village' })
  @ApiBody({ type: ShopPlaceDto })
  @ApiResponse({ status: 200, type: LocalBodiesAnswerDto })
  @ApiResponse({ status: 400, description: FIELD })
  @ApiResponse({ status: 404, description: 'No such shop or place of the company.' })
  @ApiResponse({ status: 409, description: MEANWHILE })
  setShopPlace(@CurrentUser() user: RequestUser, @Param('shopId', new ParseUUIDPipe()) shopId: string, @Body(new NamedFields(ShopPlaceDto)) dto: Checked<ShopPlaceDto>): Promise<LocalBodiesDto> {
    return this.places.setShopPlace(user, shopId, dto);
  }
}
