import { Body, Controller, Delete, Header, Put, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { AllowStaff } from '../../common/decorators/allow-staff.decorator';
import { AuthenticatedOnly } from '../../common/decorators/authenticated-only.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HR_APP_LIMIT } from '../hr-app/hr-app-limits';
import { HrSetupAnswer } from '../hr-setup/hr-setup.dto';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import { PushTokenDto } from './push-token.dto';
import { PushTokenService } from './push-token.service';

/** The HR app: where this phone gets its pushes. */
@ApiTags('hr-me')
@ApiBearerAuth()
@RequiresModule('employees')
@Throttle(HR_APP_LIMIT)
@AuthenticatedOnly('the phone of the sign-in itself, by the employee the login is linked to')
@ApiResponse({ status: 400, description: 'details.field names the field that is wrong. Without it: not called from the HR app.' })
@ApiResponse({ status: 401, description: 'PHONE_SIGNED_OUT or SIGNED_OUT: this sign-in has ended.' })
@ApiResponse({ status: 403, description: 'NOT_AN_EMPLOYEE.' })
@Controller('hr/me/push-token')
export class PushTokenController {
  constructor(private readonly tokens: PushTokenService) {}

  @AllowStaff()
  @Put()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: send pushes to this phone. Send it at each start, after a change of the company, and when Firebase gives another token; the same one twice changes nothing' })
  @ApiBody({ type: PushTokenDto })
  @ApiResponse({ status: 200, type: HrSetupAnswer })
  keep(@CurrentUser() user: RequestUser, @Req() req: Request, @Body(new NamedFields(PushTokenDto)) { token }: Checked<PushTokenDto>): Promise<void> {
    return this.tokens.keep(user, req.headers, token);
  }

  @AllowStaff()
  @Delete()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: no more pushes to this phone, before signing out. Also when there were none' })
  @ApiResponse({ status: 200, type: HrSetupAnswer })
  forget(@CurrentUser() user: RequestUser, @Req() req: Request): Promise<void> {
    return this.tokens.forget(user, req.headers);
  }
}
