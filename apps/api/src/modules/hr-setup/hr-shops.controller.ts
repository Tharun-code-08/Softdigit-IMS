import { Body, Controller, Get, Param, ParseUUIDPipe, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HrAttendanceGuard } from './hr-attendance.guard';
import { HrShopAnswerDto, HrShopsAnswerDto, SaveHrShopDto, type HrShopDto } from './hr-shops.dto';
import { HrShopsService } from './hr-shops.service';
import { NamedFields, type Checked } from './refusals';

@ApiTags('hr-shops')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(HrAttendanceGuard)
@ApiResponse({ status: 403, description: 'Attendance is not switched on for the company, or the right is missing. PEOPLE_READ_ONLY: with an HR role in the company only the Owner and HR change something.' })
@Controller('hr-shops')
export class HrShopsController {
  constructor(private readonly shops: HrShopsService) {}

  @RequirePermission('employee:read')
  @Get()
  @ApiOperation({ summary: 'The active shops by name, with their location, check-in rules and first day of attendance' })
  @ApiResponse({ status: 200, type: HrShopsAnswerDto })
  list(@CurrentUser() user: RequestUser): Promise<HrShopDto[]> {
    return this.shops.list(user);
  }

  @RequirePermission('employee:write')
  @Put(':shopId')
  @ApiOperation({ summary: 'Save the location, check-in rules and first day of attendance of a shop' })
  @ApiBody({ type: SaveHrShopDto })
  @ApiResponse({ status: 200, type: HrShopAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong.' })
  @ApiResponse({ status: 404, description: 'No active shop of the company.' })
  save(@CurrentUser() user: RequestUser, @Param('shopId', new ParseUUIDPipe()) shopId: string, @Body(new NamedFields(SaveHrShopDto)) dto: Checked<SaveHrShopDto>): Promise<HrShopDto> {
    return this.shops.save(user, shopId, dto);
  }
}
