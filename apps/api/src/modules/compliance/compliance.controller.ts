import { Controller, ForbiddenException, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireAnyPermission } from '../../common/decorators/require-any-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { ComplianceService } from './compliance.service';

/**
 * Compliance home (B1.1). The service checks that e-way bills or GST & TDS (the compliance module) is on. The PAN and GST
 * numbers of the company are for people who work with its shops or its taxes, not for every login (a supplier has one too).
 */
@ApiTags('compliance')
@ApiBearerAuth()
@RequireAnyPermission('compliance:read', 'shop:read')
@Controller('compliance')
export class ComplianceController {
  constructor(private readonly compliance: ComplianceService) {}

  @Get('summary')
  summary(@CurrentUser() user: RequestUser) {
    this.refuseApiKey(user);
    return this.compliance.summary(user);
  }

  @Get('tax-identity')
  taxIdentity(@CurrentUser() user: RequestUser) {
    this.refuseApiKey(user);
    return this.compliance.taxIdentity(user);
  }

  /** Asking for a permission would otherwise open these routes to every key that may read shops. */
  private refuseApiKey(user: RequestUser) {
    if (user.apiKeyId) throw new ForbiddenException('API keys cannot be used for this request');
  }
}
