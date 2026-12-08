import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { ComplianceService } from './compliance.service';

/** Compliance home (B1.1). The service checks that e-way bills or GST & TDS (the compliance module) is on. */
@ApiTags('compliance')
@ApiBearerAuth()
@Controller('compliance')
export class ComplianceController {
  constructor(private readonly compliance: ComplianceService) {}

  @Get('summary')
  summary(@CurrentUser() user: RequestUser) {
    return this.compliance.summary(user);
  }

  @Get('tax-identity')
  taxIdentity(@CurrentUser() user: RequestUser) {
    return this.compliance.taxIdentity(user);
  }
}
