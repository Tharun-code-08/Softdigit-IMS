import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { HrPages } from '../../common/auth/hr-door.guard';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { HrSetupAvailableAnswerDto } from './hr-setup.dto';

@ApiTags('hr-setup')
@ApiBearerAuth()
@RequiresModule('employees')
@HrPages()
@Controller('hr-setup')
export class HrSetupController {
  constructor(private readonly flags: FeatureFlagsService) {}

  @RequirePermission('employee:read')
  @Get('available')
  @ApiOperation({ summary: 'Whether attendance is switched on for this company; also answers while it is off' })
  @ApiResponse({ status: 200, type: HrSetupAvailableAnswerDto })
  async available(@CurrentUser() user: RequestUser): Promise<{ available: boolean }> {
    return { available: await this.flags.isEnabled(requireCompanyId(user), 'hr-attendance') };
  }
}
