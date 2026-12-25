import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../common/auth/hr-door.guard';
import { HrOffice } from '../../common/auth/hr-office.service';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { ruleOn } from '../hr-settings/company-rules';
import { loadCompanyRules } from '../hr-settings/company-rules.loader';
import { LeaveAvailableAnswerDto, type LeaveAvailableDto } from './leave.dto';

@ApiTags('hr-leave')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@Controller('hr-leave')
export class HrLeaveController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hrOffice: HrOffice,
  ) {}

  @RequirePermission('employee:write')
  @Get('available')
  @ApiOperation({ summary: 'Whether leave is switched on for this company, and since when it is kept here; also answers while it is off' })
  @ApiResponse({ status: 200, type: LeaveAvailableAnswerDto })
  async available(@CurrentUser() user: RequestUser): Promise<LeaveAvailableDto> {
    const companyId = requireCompanyId(user);
    if (!(await this.hrOffice.has(companyId, 'hr-leave'))) return { available: false, from: null, yearStart: 1 };
    const [rules, today] = await Promise.all([loadCompanyRules(this.prisma, companyId), companyToday(this.prisma, companyId)]);
    return { available: true, from: ruleOn(rules, 'LEAVE_FROM', today), yearStart: ruleOn(rules, 'LEAVE_YEAR_START', today) };
  }
}
