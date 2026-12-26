import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiProduces, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { HrPages, RequireHrCode } from '../../../common/auth/hr-door.guard';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { NamedFields, type Checked } from '../../hr-setup/refusals';
import { PayrollSwitchGuard } from '../setup/payroll-switch.guard';
import { DueFilesService } from './due-files.service';
import { DueListsService } from './due-lists.service';
import { ApproveDueFileDto, DueAnswerDto, DueCorrectionsAnswerDto, DueFileCheckAnswerDto, DueFileQuery, DuesAnswerDto, MakeDueFileDto, MakeDueListDto, MoveDueDto, PayDueDto, TakeBackPaymentDto, type DueDto, type DueFileCheckDto, type PfFindingDto } from './dues.dto';
import { DuesService } from './dues.service';

const FIELD = { status: 400, description: 'details.field names the field that is wrong. Nothing was saved.' };
/** Such as PF-2027-01. */
const Due = () => Param('id');

@ApiTags('payroll')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(PayrollSwitchGuard)
@ApiResponse({ status: 403, description: "PAYROLL_OFF: not switched on for the company. OWNER_ONLY: somebody of the month is in the Owner's run. Or the right is missing." })
@Controller('payroll/dues')
export class DuesController {
  constructor(
    private readonly dues: DuesService,
    private readonly files: DueFilesService,
    private readonly lists: DueListsService,
  ) {}

  @RequirePermission('payroll:read')
  @Get()
  @ApiOperation({ summary: 'What is owed for PF, ESI, professional tax, the welfare fund and income tax by the approved runs, until when, and what was paid' })
  @ApiResponse({ status: 200, type: DuesAnswerDto })
  list(@CurrentUser() user: RequestUser): Promise<DueDto[]> {
    return this.dues.list(user);
  }

  @RequirePermission('payroll:manage')
  @Patch(':id')
  @ApiOperation({ summary: 'Move the last day, with a reason, or go back to the one of the law' })
  @ApiBody({ type: MoveDueDto })
  @ApiResponse({ status: 200, type: DueAnswerDto })
  @ApiResponse(FIELD)
  @ApiResponse({ status: 409, description: 'CHANGED_MEANWHILE, with details.by and details.at.' })
  move(@CurrentUser() user: RequestUser, @Due() id: string, @Body(new NamedFields(MoveDueDto)) dto: Checked<MoveDueDto>): Promise<DueDto> {
    return this.dues.move(user, id, dto);
  }

  @RequirePermission('payroll:manage')
  @RequireHrCode()
  @Post(':id/paid')
  @HttpCode(200)
  @ApiOperation({ summary: 'Enter a challan. A due can have several' })
  @ApiBody({ type: PayDueDto })
  @ApiResponse({ status: 200, type: DueAnswerDto })
  @ApiResponse(FIELD)
  @ApiResponse({ status: 409, description: 'CHALLAN_TWICE. KEY_USED: the key came with something else before. NO_ACCOUNT, PERIOD_CLOSED, NO_DEFAULT_SHOP: what stops the entry in the books. NO_APPROVAL_ENTRY: unpaidInBooks is missing. BOOKS_SHOW_PAY: knowsBooks is missing.' })
  pay(@CurrentUser() user: RequestUser, @Due() id: string, @Body(new NamedFields(PayDueDto)) dto: Checked<PayDueDto>): Promise<DueDto> {
    return this.dues.pay(user, id, dto);
  }

  @RequirePermission('payroll:manage')
  @RequireHrCode()
  @Post(':id/paid/:paymentId/take-back')
  @HttpCode(200)
  @ApiOperation({ summary: 'Take a payment back that was entered by mistake. It stays in the list with the reason' })
  @ApiBody({ type: TakeBackPaymentDto })
  @ApiResponse({ status: 200, type: DueAnswerDto })
  @ApiResponse({ status: 409, description: 'PERIOD_CLOSED: the month of its entry is closed in the books. NEWER_FIRST: a newer payment stands in the books.' })
  @ApiResponse(FIELD)
  takeBack(@CurrentUser() user: RequestUser, @Due() id: string, @Param('paymentId', new ParseUUIDPipe()) paymentId: string, @Body(new NamedFields(TakeBackPaymentDto)) { reason }: Checked<TakeBackPaymentDto>): Promise<DueDto> {
    return this.dues.takeBack(user, id, paymentId, reason);
  }

  @RequirePermission('payroll:read', 'employee:private')
  @Get(':id/file-check')
  @ApiOperation({ summary: 'What stops the file for PF, and what HR has to know before it is made' })
  @ApiQuery({ type: DueFileQuery })
  @ApiResponse({ status: 200, type: DueFileCheckAnswerDto })
  @ApiResponse({ status: 409, description: 'NOTHING_OPEN: nobody has to go into this file.' })
  check(@CurrentUser() user: RequestUser, @Due() id: string, @Query(new NamedFields(DueFileQuery)) { what, ownerOnly }: Checked<DueFileQuery>): Promise<DueFileCheckDto> {
    return this.files.check(user, id, { what, ownerOnly: ownerOnly === 'true' });
  }

  @RequirePermission('payroll:read', 'employee:private')
  @Get(':id/corrections')
  @ApiOperation({ summary: 'What has changed since the approved returns for PF and goes into no file, so somebody corrects it at the portal' })
  @ApiResponse({ status: 200, type: DueCorrectionsAnswerDto })
  corrections(@CurrentUser() user: RequestUser, @Due() id: string): Promise<PfFindingDto[]> {
    return this.files.corrections(user, id);
  }

  @RequirePermission('payroll:manage', 'employee:private')
  @RequireHrCode()
  @Post(':id/file')
  @HttpCode(200)
  @ApiOperation({ summary: 'The text file for PF. Each time is written down, with who is in it' })
  @ApiBody({ type: MakeDueFileDto })
  @ApiProduces('text/plain')
  @ApiResponse({ status: 200, description: 'The file' })
  @ApiResponse({ status: 409, description: 'NOTHING_OPEN. FILE_STOPPED: details.stops says what has to be put right.' })
  async file(@CurrentUser() user: RequestUser, @Due() id: string, @Body(new NamedFields(MakeDueFileDto)) dto: Checked<MakeDueFileDto>, @Res() res: Response): Promise<void> {
    const { name, content } = await this.files.make(user, id, dto);
    res.set({ 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' });
    res.send(content);
  }

  @RequirePermission('payroll:manage', 'employee:private')
  @RequireHrCode()
  @Post(':id/list')
  @HttpCode(200)
  @ApiOperation({ summary: 'The people behind professional tax of a place, the welfare fund or income tax, to type from. No official form. Each time is written down' })
  @ApiBody({ type: MakeDueListDto })
  @ApiProduces('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'text/csv')
  @ApiResponse({ status: 200, description: 'The file' })
  @ApiResponse(FIELD)
  async listFile(@CurrentUser() user: RequestUser, @Due() id: string, @Body(new NamedFields(MakeDueListDto)) dto: Checked<MakeDueListDto>, @Res() res: Response): Promise<void> {
    const { name, type, content } = await this.lists.make(user, id, dto);
    res.set({ 'Content-Type': type, 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' });
    res.send(content);
  }

  @RequirePermission('payroll:manage')
  @Post(':id/files/:fileId/approved')
  @HttpCode(200)
  @ApiOperation({ summary: 'Say when the portal approved the return with this file. From then on only what comes on top goes into another file' })
  @ApiBody({ type: ApproveDueFileDto })
  @ApiResponse({ status: 200, type: DueAnswerDto })
  @ApiResponse(FIELD)
  @ApiResponse({ status: 409, description: 'ALREADY_FILED. BASE_NOT_APPROVED: the return that this file stands on is not approved. LATER_RETURN: a later return stands on this one.' })
  approve(@CurrentUser() user: RequestUser, @Due() id: string, @Param('fileId', new ParseUUIDPipe()) fileId: string, @Body(new NamedFields(ApproveDueFileDto)) dto: Checked<ApproveDueFileDto>): Promise<DueDto> {
    return this.files.approve(user, id, fileId, dto);
  }
}
