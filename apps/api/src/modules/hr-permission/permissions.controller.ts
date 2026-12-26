import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { IdPipe } from '../hr-leave/leave-fields';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import { HrPermissionGuard } from './hr-permission.guard';
import {
  CancelPermissionDto, ChangePermissionDto, ListPermissionDto, PermissionCountAnswerDto, PermissionDetailAnswerDto, PermissionRowsAnswerDto, PermissionSavedAnswerDto, RecordPermissionDto,
  type PermissionCountDto, type PermissionDetailDto, type PermissionSavedDto,
} from './permission.dto';
import { PermissionsService } from './permissions.service';

const WRONG_FIELD = { status: 400, description: 'details.field names the field that is wrong.' };
const CHANGED = 'CHANGED_MEANWHILE, ALREADY_CANCELLED, HAS_CLOSED_DAYS: the day can no longer change.';

@ApiTags('hr-permission')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(HrPermissionGuard)
@RequirePermission('employee:write')
@ApiResponse({ status: 403, description: 'NOT_SWITCHED_ON. PEOPLE_READ_ONLY: only the Owner and HR see and change permission. Or the right is missing.' })
@Controller('hr-permission')
export class PermissionsController {
  constructor(private readonly permissions: PermissionsService) {}

  @Get()
  @ApiOperation({ summary: 'A month: how many permissions everybody has used, how many are left, and what they asked for' })
  @ApiResponse({ status: 200, type: PermissionRowsAnswerDto })
  @ApiResponse(WRONG_FIELD)
  list(@CurrentUser() user: RequestUser, @Query(new NamedFields(ListPermissionDto)) query: Checked<ListPermissionDto>) {
    return this.permissions.list(user, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One permission and what happened to it' })
  @ApiResponse({ status: 200, type: PermissionDetailAnswerDto })
  @ApiResponse({ status: 404, description: 'NOT_FOUND' })
  one(@CurrentUser() user: RequestUser, @Param('id', new IdPipe()) id: string): Promise<PermissionDetailDto> {
    return this.permissions.one(user, id);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Records permission for somebody, or sends it to whoever decides. With `preview` nothing is saved' })
  @ApiBody({ type: RecordPermissionDto })
  @ApiResponse({ status: 201, type: PermissionSavedAnswerDto })
  @ApiResponse(WRONG_FIELD)
  @ApiResponse({ status: 404, description: 'NOT_FOUND' })
  @ApiResponse({ status: 409, description: 'NO_SHIFT_THEN, OUTSIDE_SHIFT, OVERLAPS, HALF_DAY_NOT_POSSIBLE, KEY_USED.' })
  record(@CurrentUser() user: RequestUser, @Body(new NamedFields(RecordPermissionDto)) body: Checked<RecordPermissionDto>): Promise<PermissionSavedDto> {
    return this.permissions.record(user, body);
  }

  @Post(':id/change')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Another day or other times. With `preview` nothing is saved' })
  @ApiBody({ type: ChangePermissionDto })
  @ApiResponse({ status: 201, type: PermissionCountAnswerDto })
  @ApiResponse(WRONG_FIELD)
  @ApiResponse({ status: 404, description: 'NOT_FOUND' })
  @ApiResponse({ status: 409, description: `${CHANGED} NO_SHIFT_THEN, OUTSIDE_SHIFT, OVERLAPS.` })
  change(@CurrentUser() user: RequestUser, @Param('id', new IdPipe()) id: string, @Body(new NamedFields(ChangePermissionDto)) body: Checked<ChangePermissionDto>): Promise<PermissionCountDto> {
    return this.permissions.change(user, id, body);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Cancels permission, also after its day. One of the month that was unpaid can be paid then' })
  @ApiBody({ type: CancelPermissionDto })
  @ApiResponse({ status: 201, description: '{ ok: true }' })
  @ApiResponse(WRONG_FIELD)
  @ApiResponse({ status: 404, description: 'NOT_FOUND' })
  @ApiResponse({ status: 409, description: CHANGED })
  cancel(@CurrentUser() user: RequestUser, @Param('id', new IdPipe()) id: string, @Body(new NamedFields(CancelPermissionDto)) body: Checked<CancelPermissionDto>): Promise<{ ok: true }> {
    return this.permissions.cancel(user, id, body);
  }
}
