import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireAnyPermission } from '../../common/decorators/require-any-permission.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HrPeopleGuard } from '../hr-setup/hr-people.guard';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import { RULE_KEYS } from './company-rules';
import type { HrContact } from './hr-contact';
import { HrContactsAnswerDto, HrSettingAnswerDto, HrSettingsAnswerDto, SetHrSettingDto, TakeBackHrSettingDto, type HrSettingDto } from './hr-settings.dto';
import { HrSettingsService } from './hr-settings.service';

@ApiTags('hr-settings')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(HrPeopleGuard)
@ApiResponse({ status: 403, description: 'NOT_SWITCHED_ON: not switched on for the company. PEOPLE_READ_ONLY: with an HR role in the company only the Owner and HR change this. Or the right is missing.' })
@Controller('hr-settings')
export class HrSettingsController {
  constructor(private readonly settings: HrSettingsService) {}

  // Each setting asks for a right of its own (RULE_RIGHTS), so the service decides.
  @RequireAnyPermission('employee:write', 'payroll:read')
  @Get()
  @ApiOperation({ summary: 'Every setting that this person may see, with its value today, the coming changes and the earlier values' })
  @ApiResponse({ status: 200, type: HrSettingsAnswerDto })
  list(@CurrentUser() user: RequestUser): Promise<HrSettingDto[]> {
    return this.settings.list(user);
  }

  @RequirePermission('employee:write')
  @Get('contacts')
  @ApiOperation({ summary: 'Who can be named as the contact person for HR: the Owners, and who works for HR' })
  @ApiResponse({ status: 200, type: HrContactsAnswerDto })
  contacts(@CurrentUser() user: RequestUser): Promise<HrContact[]> {
    return this.settings.contacts(user);
  }

  @RequireAnyPermission('employee:write', 'payroll:manage')
  @Post(':key')
  @ApiOperation({ summary: 'Change a setting from today or a later day on; a second change for the same day replaces the first' })
  @ApiParam({ name: 'key', enum: RULE_KEYS })
  @ApiBody({ type: SetHrSettingDto })
  @ApiResponse({ status: 201, type: HrSettingAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong. CONTACT_NOT_VALID: this login cannot stand for HR.' })
  @ApiResponse({ status: 404, description: 'SETTING_UNKNOWN' })
  @ApiResponse({ status: 409, description: 'CHANGED_MEANWHILE: details.by and details.at say who changed it and when. LEAVE_HAS_BALANCES: it cannot change any more. CREDIT_WITH_THE_YEAR: a leave type would be given in another way from inside a leave year on.' })
  set(@CurrentUser() user: RequestUser, @Param('key') key: string, @Body(new NamedFields(SetHrSettingDto)) dto: Checked<SetHrSettingDto>): Promise<HrSettingDto> {
    return this.settings.set(user, key, dto);
  }

  @RequireAnyPermission('employee:write', 'payroll:manage')
  @Delete(':key/:id')
  @ApiOperation({ summary: 'Take back a change that has not started' })
  @ApiParam({ name: 'key', enum: RULE_KEYS })
  @ApiQuery({ name: 'version', type: 'integer', required: false })
  @ApiResponse({ status: 200, type: HrSettingAnswerDto })
  @ApiResponse({ status: 404, description: 'SETTING_UNKNOWN, or no such change.' })
  @ApiResponse({ status: 409, description: 'SETTING_HAS_STARTED, LEAVE_HAS_BALANCES, CREDIT_WITH_THE_YEAR, or CHANGED_MEANWHILE: details.by and details.at say who changed it and when.' })
  takeBack(@CurrentUser() user: RequestUser, @Param('key') key: string, @Param('id', new ParseUUIDPipe()) id: string, @Query(new NamedFields(TakeBackHrSettingDto)) { version }: Checked<TakeBackHrSettingDto>): Promise<HrSettingDto> {
    return this.settings.takeBack(user, key, id, version);
  }
}
