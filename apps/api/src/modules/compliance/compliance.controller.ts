import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { ComplianceService } from './compliance.service';
import { AuthenticatedOnly } from '../../common/decorators/authenticated-only.decorator';

/** Compliance home (B1.1). The service checks that e-way bills or accounting is on. */
@ApiTags('compliance')
@ApiBearerAuth()
@AuthenticatedOnly('ComplianceService requires a company with e-way bills or accounting on, shows accounting figures only with accounting:read, and limits shop-scoped roles to their shops')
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
