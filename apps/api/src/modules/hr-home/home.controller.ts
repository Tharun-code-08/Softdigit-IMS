import { Controller, Get, Header, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireAnyPermission } from '../../common/decorators/require-any-permission.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HrAttendanceGuard } from '../hr-setup/hr-attendance.guard';
import { HrPeopleGuard } from '../hr-setup/hr-people.guard';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import { HomeAnswerDto, HomeTodayAnswerDto, HomeTodayQueryDto, type HomeDto, type HomeTodayDto } from './home.dto';
import { HomeService } from './home.service';

@ApiTags('hr-home')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@UseGuards(HrPeopleGuard)
@Controller('hr-home')
export class HomeController {
  constructor(private readonly homeService: HomeService) {}

  // Reading staff is enough to ask, so that everybody who opens the HR pages learns whether Home is there for them. Reading pay is too, for who still has to be paid.
  @RequireAnyPermission('employee:read', 'payroll:read')
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'What HR and the Owner see first, worked out at this moment' })
  @ApiResponse({ status: 200, type: HomeAnswerDto })
  @ApiResponse({ status: 403, description: 'NOT_SWITCHED_ON, or PEOPLE_READ_ONLY for somebody who may not change staff records, unless they see pay and the new payroll has started: then lastPays alone' })
  home(@CurrentUser() user: RequestUser): Promise<HomeDto> {
    return this.homeService.home(user);
  }

  @UseGuards(HrAttendanceGuard)
  @RequirePermission('employee:write')
  @Get('today')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'How many people are in, late, off or missing now, as GET /attendance shows them' })
  @ApiQuery({ type: HomeTodayQueryDto })
  @ApiResponse({ status: 200, type: HomeTodayAnswerDto })
  @ApiResponse({ status: 400, description: 'details.field names the field that is wrong.' })
  @ApiResponse({ status: 403, description: 'NOT_SWITCHED_ON, attendance is not switched on, or the right is missing' })
  today(@CurrentUser() user: RequestUser, @Query(new NamedFields(HomeTodayQueryDto)) { shopId }: Checked<HomeTodayQueryDto>): Promise<HomeTodayDto> {
    return this.homeService.today(user, shopId);
  }
}
