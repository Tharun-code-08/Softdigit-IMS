import { Body, Controller, Get, Header, HttpCode, Param, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { HrNotificationTopic } from '@prisma/client';
import type { Request } from 'express';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { AllowStaff } from '../../common/decorators/allow-staff.decorator';
import { AuthenticatedOnly } from '../../common/decorators/authenticated-only.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { HR_APP_LIMIT } from '../hr-app/hr-app-limits';
import { NamedFields, type Checked } from '../hr-setup/refusals';
import { ChooseNotificationDto, NotificationChoicesAnswerDto, type NotificationChoicesDto } from './notification-choices.dto';
import { NotificationChoicesService } from './notification-choices.service';

/** The HR app: which notifications a person wants on their phone. */
@ApiTags('hr-me')
@ApiBearerAuth()
@RequiresModule('employees')
@Throttle(HR_APP_LIMIT)
@AuthenticatedOnly("the caller's own choices, by the employee their login is linked to")
@ApiResponse({ status: 400, description: 'details.field names the field that is wrong. Without it: not called from the HR app.' })
@ApiResponse({ status: 401, description: 'PHONE_SIGNED_OUT: this phone was signed out and has no newer sign-in.' })
@ApiResponse({ status: 403, description: 'NOT_AN_EMPLOYEE.' })
@Controller('hr/me/notification-choices')
export class NotificationChoicesController {
  constructor(private readonly choices: NotificationChoicesService) {}

  @AllowStaff()
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: which notifications the caller wants. The list of notices always shows all of them' })
  @ApiResponse({ status: 200, type: NotificationChoicesAnswerDto })
  get(@CurrentUser() user: RequestUser, @Req() req: Request): Promise<NotificationChoicesDto> {
    return this.choices.get(user, req.headers);
  }

  @AllowStaff()
  @Post(':topic')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'HR app: switch one kind of notification on or off. Answers with all of them as they are then' })
  @ApiParam({ name: 'topic', enum: HrNotificationTopic })
  @ApiBody({ type: ChooseNotificationDto })
  @ApiResponse({ status: 200, type: NotificationChoicesAnswerDto })
  choose(@CurrentUser() user: RequestUser, @Req() req: Request, @Param('topic') topic: string, @Body(new NamedFields(ChooseNotificationDto)) { on }: Checked<ChooseNotificationDto>): Promise<NotificationChoicesDto> {
    return this.choices.choose(user, req.headers, topic, on);
  }
}
